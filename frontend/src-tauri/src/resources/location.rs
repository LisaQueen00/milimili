use super::*;
use tauri::Emitter;
use tempfile::NamedTempFile;
use tokio::sync::RwLock;
pub static ACCESS: RwLock<()> = RwLock::const_new(());
const OFFLINE: &str = "unavailable";

#[derive(serde::Serialize, Deserialize, Default)]
struct Config {
    custom: Option<PathBuf>,
    owner: String,
    // Only the exact files of an interrupted copy or completed migration may be removed.
    cleanup: Option<(PathBuf, Vec<PathBuf>)>,
}
fn config(base: &Path) -> PathBuf {
    base.join("attachment-location.json")
}
fn load(base: &Path) -> Result<Config> {
    let file = config(base);
    if !store::safe(&file)? {
        return Ok(Config::default());
    }
    serde_json::from_reader(File::open(file).map_err(|_| DISK)?).map_err(|_| DISK)
}
fn save(base: &Path, c: &Config) -> Result<()> {
    let mut tmp = NamedTempFile::new_in(base).map_err(|_| DISK)?;
    serde_json::to_writer(&mut tmp, c).map_err(|_| DISK)?;
    tmp.as_file().sync_all().map_err(|_| DISK)?;
    tmp.persist(config(base)).map_err(|_| DISK)?;
    #[cfg(unix)]
    File::open(base)
        .and_then(|f| f.sync_all())
        .map_err(|_| DISK)?;
    Ok(())
}
fn valid(path: &Path) -> Result<()> {
    if !path.is_absolute() || !path.is_dir() {
        return Err(OFFLINE);
    }
    for p in path.ancestors() {
        if !store::safe(p)? {
            return Err(OFFLINE);
        }
    }
    Ok(())
}
pub fn base(app: &tauri::AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|_| DISK)?;
    fs::create_dir_all(&dir).map_err(|_| DISK)?;
    if !store::safe(&dir)? {
        return Err(DISK);
    }
    Ok(dir)
}
fn marker(dir: &Path, c: &Config, create: bool) -> Result<()> {
    let path = dir.join("resources/.milimili-owner");
    if create && !store::safe(&path)? {
        let mut f = File::create_new(&path).map_err(|_| DISK)?;
        f.write_all(c.owner.as_bytes())
            .and_then(|_| f.sync_all())
            .map_err(|_| DISK)?;
    }
    if !store::safe(&path)?
        || c.owner.len() != 48
        || path.metadata().map_err(|_| OFFLINE)?.len() != 48
        || fs::read_to_string(path).map_err(|_| OFFLINE)? != c.owner
    {
        return Err(OFFLINE);
    }
    Ok(())
}
fn active(base: &Path, c: &Config) -> Result<PathBuf> {
    if let Some(dir) = &c.custom {
        valid(&dir.join("resources/accounts"))?;
        marker(dir, c, false)?;
        Ok(dir.clone())
    } else {
        Ok(base.to_owned())
    }
}
pub fn current(app: &tauri::AppHandle) -> Result<PathBuf> {
    let dir = base(app)?;
    active(&dir, &load(&dir)?)
}

#[cfg(windows)]
fn available(path: &Path) -> Result<u64> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(
            path: *const u16,
            free: *mut u64,
            total: *mut u64,
            unused: *mut u64,
        ) -> i32;
    }
    let w: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut n = 0;
    // The terminated path and output remain live for this synchronous call.
    if unsafe {
        GetDiskFreeSpaceExW(
            w.as_ptr(),
            &mut n,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    } == 0
    {
        return Err(DISK);
    }
    Ok(n)
}
#[cfg(not(windows))]
fn available(path: &Path) -> Result<u64> {
    let out = std::process::Command::new("/bin/df")
        .arg("-Pk")
        .arg(path)
        .output()
        .map_err(|_| DISK)?;
    if !out.status.success() {
        return Err(DISK);
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .nth(1)
        .and_then(|s| s.split_whitespace().nth(3))
        .and_then(|s| s.parse::<u64>().ok())
        .and_then(|v| v.checked_mul(1024))
        .ok_or(DISK)
}

fn scan(root: &Path, rel: &Path, files: &mut Vec<PathBuf>) -> Result<u64> {
    let dir = root.join(rel);
    if !store::safe(&dir)? {
        return Ok(0);
    }
    let mut total = 0u64;
    for entry in fs::read_dir(dir).map_err(|_| DISK)? {
        let p = entry.map_err(|_| DISK)?.path();
        if !store::safe(&p)? {
            return Err(DISK);
        }
        let name = p.file_name().and_then(|s| s.to_str()).ok_or(DISK)?;
        let child = rel.join(name);
        let depth = child.components().count();
        let hex = |len| name.len() == len && name.bytes().all(|b| b.is_ascii_hexdigit());
        if p.is_dir() {
            if !match depth {
                1 => hex(64),
                2 => matches!(name, "objects" | "staging"),
                3 => hex(2),
                _ => false,
            } {
                continue;
            }
            total = total.checked_add(scan(root, &child, files)?).ok_or(DISK)?;
        } else if name.starts_with(".import-")
            || (depth == 4 && hex(64))
            || (depth == 3 && rel.ends_with("staging") && Uuid::parse_str(name).is_ok())
        {
            total = total
                .checked_add(p.metadata().map_err(|_| DISK)?.len())
                .ok_or(DISK)?;
            files.push(child)
        }
    }
    Ok(total)
}
fn accounts(dir: &Path) -> Result<PathBuf> {
    store::dir(&store::dir(dir, "resources")?, "accounts")
}
fn cleanup(base: &Path, c: &mut Config) -> Result<()> {
    let Some((dir, files)) = &c.cleanup else {
        return Ok(());
    };
    if dir == c.custom.as_deref().unwrap_or(base) {
        return Err(DISK);
    }
    let root = dir.join("resources/accounts");
    valid(&root)?;
    active(base, c)?;
    if dir != base {
        marker(dir, c, false)?;
    }
    for rel in files {
        if rel
            .components()
            .any(|v| !matches!(v, std::path::Component::Normal(_)))
        {
            return Err(DISK);
        }
        let path = root.join(rel);
        for parent in path.ancestors() {
            store::safe(parent)?;
        }
        if store::safe(&path)? {
            fs::remove_file(path).map_err(|_| DISK)?
        }
    }
    for rel in files {
        for ancestor in root.join(rel).parent().ok_or(DISK)?.ancestors() {
            if ancestor == root {
                break;
            }
            let _ = fs::remove_dir(ancestor);
        }
    }
    c.cleanup = None;
    save(base, c)
}

fn migrate(base: &Path, target: Option<PathBuf>, progress: impl Fn(usize, usize)) -> Result<()> {
    let mut c = load(base)?;
    let old = active(base, &c)?;
    cleanup(base, &mut c)?;
    let dest = target.as_deref().unwrap_or(base);
    if dest == old {
        return Ok(());
    }
    valid(dest)?;
    let src = accounts(&old)?;
    let dst = accounts(dest)?;
    let a = src.canonicalize().map_err(|_| DISK)?;
    let b = dst.canonicalize().map_err(|_| DISK)?;
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err("conflict");
    }
    if fs::read_dir(&dst).map_err(|_| DISK)?.next().is_some() {
        return Err("conflict");
    }
    let mut files = vec![];
    let size = scan(&src, Path::new(""), &mut files)?;
    NamedTempFile::new_in(&dst).map_err(|_| DISK)?;
    if available(&dst)? < size.saturating_add(1048576) {
        return Err("space");
    }
    if c.owner.is_empty() {
        c.owner = local::random()?;
        save(base, &c)?;
    }
    if dest != base {
        marker(dest, &c, true)?;
    }
    c.cleanup = Some((dest.to_owned(), files.clone()));
    save(base, &c)?;
    for (i, rel) in files.iter().enumerate() {
        let from = src.join(rel);
        let to = dst.join(rel);
        let mut parent = dst.clone();
        for component in rel.parent().ok_or(DISK)?.iter() {
            parent = store::dir(&parent, component.to_str().ok_or(DISK)?)?;
        }
        let len = from.metadata().map_err(|_| DISK)?.len();
        let mut out = File::create_new(&to).map_err(|_| DISK)?;
        let hash = store::copy_hash(File::open(&from).map_err(|_| DISK)?, &mut out, len)?;
        out.sync_all().map_err(|_| DISK)?;
        drop(out);
        if rel.components().count() == 4
            && rel.file_name().and_then(|s| s.to_str()) != Some(hash.as_str())
        {
            return Err(BAD);
        }
        if !store::verify(&to, &hash, len)? {
            return Err(BAD);
        }
        progress(i + 1, files.len());
    }
    if dest != base {
        marker(dest, &c, false)?;
    }
    c.custom = target;
    c.cleanup = Some((old, files));
    save(base, &c)?;
    cleanup(base, &mut c).map_err(|_| "cleanup")
}

#[tauri::command]
pub async fn attachment_storage(
    app: tauri::AppHandle,
    action: String,
    context: String,
) -> Result<Value> {
    local::lock(&app)?.check(&context)?;
    let base = base(&app)?;
    if action == "status" {
        let c = load(&base)?;
        let dir = c.custom.as_deref().unwrap_or(&base);
        return Ok(
            json!({"path":dir.join("resources"),"custom":c.custom.is_some(),"available":active(&base,&c).is_ok(),"pending":c.cleanup.is_some()}),
        );
    }
    if action == "open" {
        let _guard = ACCESS.read().await;
        let root = store::dir(&current(&app)?, "resources")?;
        #[cfg(target_os = "macos")]
        std::process::Command::new("/usr/bin/open")
            .arg(&root)
            .spawn()
            .map_err(|_| DISK)?;
        #[cfg(windows)]
        std::process::Command::new("explorer.exe")
            .arg(&root)
            .spawn()
            .map_err(|_| DISK)?;
        return Ok(Value::Null);
    }
    let parent = match action.as_str() {
        #[cfg(any(target_os = "macos", windows))]
        "choose" => {
            let Some(handle) = rfd::AsyncFileDialog::new().pick_folder().await else {
                return Ok(Value::Null);
            };
            Some(handle.path().to_owned())
        }
        "default" | "cleanup" => None,
        _ => return Err(BAD),
    };
    let guard = ACCESS.write().await;
    local::lock(&app)?.check(&context)?;
    blocking(move || {
        let _guard = guard;
        if action == "cleanup" {
            cleanup(&base, &mut load(&base)?)?
        } else {
            let target = if let Some(parent) = parent {
                valid(&parent)?;
                for root in [&base, &current(&app)?] {
                    if parent
                        .canonicalize()
                        .map_err(|_| DISK)?
                        .starts_with(root.canonicalize().map_err(|_| DISK)?)
                    {
                        return Err("conflict");
                    }
                }
                let dir = parent.join("milimili-attachments");
                if store::safe(&dir)?
                    && fs::read_dir(&dir)
                        .map_err(|_| DISK)?
                        .any(|entry| entry.map_or(true, |f| f.file_name() != "resources"))
                {
                    return Err("conflict");
                }
                Some(store::dir(&parent, "milimili-attachments")?)
            } else {
                None
            };
            migrate(&base, target, |done, total| {
                let _ = app.emit("attachment-progress", (done, total));
            })?;
        }
        Ok(json!(true))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn storage_roundtrip() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let external = store::dir(&base, "external").unwrap();
        let original = store::scope(&base, "https://test.invalid", "one").unwrap();
        let staging = store::dir(&original, "staging")
            .unwrap()
            .join("00000000-0000-0000-0000-000000000001");
        fs::write(&staging, b"partial").unwrap();
        let source = base.join("sample");
        fs::write(&source, b"hello").unwrap();
        let file = store::import(&original, &source, 16).unwrap();
        let hash = file["sha256"].as_str().unwrap();
        let path = store::object(&original, hash).unwrap();
        migrate(&base, Some(external.clone()), |_, _| {}).unwrap();
        assert!(!path.exists() && !staging.exists());
        let config = load(&base).unwrap();
        let new = active(&base, &config).unwrap();
        let one = store::scope(&new, "https://test.invalid", "one").unwrap();
        let two = store::scope(&new, "https://test.invalid", "two").unwrap();
        assert!(store::verify(&store::object(&one, hash).unwrap(), hash, 5).unwrap());
        assert!(!store::object(&two, hash).unwrap().exists());
        let offline = base.join("offline");
        fs::rename(&external, &offline).unwrap();
        assert_eq!(active(&base, &config), Err(OFFLINE));
        accounts(&store::dir(&base, "external").unwrap()).unwrap();
        assert_eq!(active(&base, &config), Err(OFFLINE));
        fs::rename(&external, base.join("other-disk")).unwrap();
        fs::rename(offline, &external).unwrap();
        migrate(&base, None, |_, _| {}).unwrap();
        assert_eq!(fs::read(staging).unwrap(), b"partial");
        assert_eq!(fs::read(path).unwrap(), b"hello");
        assert!(load(&base).unwrap().custom.is_none());
    }
    #[test]
    fn storage_failure_and_retry() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let external = store::dir(&base, "external").unwrap();
        let root = store::scope(&base, "server", "one").unwrap();
        let hash = hex::encode(ring::digest::digest(&ring::digest::SHA256, b"correct"));
        let path = store::object(&root, &hash).unwrap();
        fs::write(&path, b"corrupted").unwrap();
        assert_eq!(migrate(&base, Some(external.clone()), |_, _| {}), Err(BAD));
        assert_eq!(fs::read(&path).unwrap(), b"corrupted");
        assert_eq!(active(&base, &load(&base).unwrap()).unwrap(), base);
        fs::write(&path, b"correct").unwrap();
        let unrelated = accounts(&external).unwrap().join("keep.txt");
        fs::write(&unrelated, b"private").unwrap();
        assert_eq!(
            migrate(&base, Some(external.clone()), |_, _| {}),
            Err("conflict")
        );
        assert_eq!(fs::read(&unrelated).unwrap(), b"private");
        assert!(path.exists());
        fs::remove_file(unrelated).unwrap();
        migrate(&base, Some(external), |_, _| {}).unwrap();
        assert!(!path.exists());
    }
}

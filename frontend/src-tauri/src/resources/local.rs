use super::*;
use ring::rand::{SecureRandom, SystemRandom};
use std::{collections::HashMap, time::Instant};

#[derive(Default)]
pub struct Local(pub Mutex<Session>);
#[derive(Default)]
pub struct Session {
    generation: u64,
    credential: Option<(String, ring::digest::Digest)>,
    pub identity: Option<(String, String, String)>,
    pub nonce: String,
    pub media: HashMap<String, (String, u64, &'static str)>,
    paths: HashMap<String, (Instant, PathBuf, bool)>,
}
pub fn random() -> Result<String> {
    let mut bytes = [0; 24];
    SystemRandom::new().fill(&mut bytes).map_err(|_| BAD)?;
    Ok(hex::encode(bytes))
}
impl Session {
    pub fn login(&mut self, server: &str, token: Option<&str>) {
        self.revoke();
        self.credential = token.map(|t| {
            (
                server.to_owned(),
                ring::digest::digest(&ring::digest::SHA256, t.as_bytes()),
            )
        });
    }
    pub fn begin_bind(&mut self, server: &str, token: &str) -> Result<u64> {
        let (origin, digest) = self.credential.as_ref().ok_or("auth")?;
        if origin != server
            || digest.as_ref()
                != ring::digest::digest(&ring::digest::SHA256, token.as_bytes()).as_ref()
        {
            return Err("auth");
        }
        self.generation = self.generation.wrapping_add(1);
        Ok(self.generation)
    }
    pub fn finish_bind(
        &mut self,
        generation: u64,
        identity: (String, String, String),
    ) -> Result<String> {
        if self.generation != generation {
            return Err("auth");
        }
        self.bind(identity)
    }
    fn revoke_context(&mut self, context: &str) {
        if self.check(context).is_ok() {
            self.identity = None;
            self.nonce.clear();
            self.paths.clear();
            self.media.clear();
        }
    }
    fn revoke(&mut self) {
        *self = Self {
            generation: self.generation.wrapping_add(1),
            credential: self.credential.take(),
            ..Default::default()
        };
    }
    pub fn check(&self, nonce: &str) -> Result<()> {
        if self.identity.is_none() || self.nonce != nonce {
            return Err("auth");
        }
        Ok(())
    }
    pub fn prune(&mut self) {
        self.paths
            .retain(|_, (t, _, _)| t.elapsed() < Duration::from_secs(180));
    }
    fn issue(&mut self, path: PathBuf, save: bool) -> Result<String> {
        self.prune();
        if self.paths.len() >= 64 {
            return Err("limits");
        }
        let id = random()?;
        self.paths.insert(id.clone(), (Instant::now(), path, save));
        Ok(id)
    }
    fn take(&mut self, nonce: &str, id: &str, save: bool) -> Result<PathBuf> {
        self.check(nonce)?;
        self.prune();
        let (_, path, kind) = self.paths.remove(id).ok_or("selection")?;
        if kind != save {
            return Err("selection");
        }
        Ok(path)
    }
    pub fn bind(&mut self, identity: (String, String, String)) -> Result<String> {
        self.revoke();
        self.nonce = random()?;
        self.identity = Some(identity);
        Ok(self.nonce.clone())
    }
    pub fn select(&mut self, nonce: &str, paths: Vec<PathBuf>) -> Result<Value> {
        self.check(nonce)?;
        if paths.len() > 16 {
            return Err("limits");
        }
        let mut list = vec![];
        for path in paths {
            if !store::safe(&path)? || !path.is_file() {
                return Err("selection");
            }
            let size = path.metadata().map_err(|_| DISK)?.len();
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("selection")?
                .to_owned();
            list.push(json!({"name":name,"size":size,"selection":self.issue(path,false)?}));
        }
        Ok(json!(list))
    }
}
pub fn lock(app: &tauri::AppHandle) -> Result<std::sync::MutexGuard<'_, Session>> {
    app.state::<Local>().inner().0.lock().map_err(|_| DISK)
}
#[tauri::command]
pub fn revoke_files(app: tauri::AppHandle, context: String) -> Result<()> {
    lock(&app)?.revoke_context(&context);
    Ok(())
}

#[tauri::command]
pub async fn paste_image(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<Value> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or(BAD)
    };
    let nonce = header("x-session")?;
    let (server, user, _) = {
        let s = lock(&app)?;
        s.check(nonce)?;
        s.identity.clone().ok_or("auth")?
    };
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err(BAD);
    };
    let max = header("x-limit")?
        .parse::<usize>()
        .map_err(|_| BAD)?
        .min(16 << 20);
    if data.is_empty() || data.len() > max {
        return Err("size");
    }
    let ext = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if data.starts_with(&[255, 216, 255]) {
        "jpeg"
    } else if data.starts_with(b"GIF8") {
        "gif"
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        return Err("image");
    };
    let _access = location::ACCESS.read().await;
    let root = store::scope(&location::current(&app)?, &server, &user)?;
    let mut tmp = tempfile::NamedTempFile::new_in(&root).map_err(|_| DISK)?;
    tmp.write_all(data).map_err(|_| DISK)?;
    let mut file = store::import(&root, tmp.path(), max as u64)?;
    lock(&app)?.check(nonce)?;
    file["name"] = json!(format!("剪贴板-{}.{}", &random()?[..8], ext));
    file["mime"] = json!(format!("image/{ext}"));
    Ok(file)
}

pub async fn run(app: tauri::AppHandle, root: PathBuf, step: Step) -> Result<Value> {
    let nonce = step.context.ok_or("auth")?;
    lock(&app)?.check(&nonce)?;
    match step.action.as_str() {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        "pickMany" => {
            let Some(files) = rfd::AsyncFileDialog::new().pick_files().await else {
                return Ok(Value::Null);
            };
            let list = lock(&app)?.select(
                &nonce,
                files.into_iter().map(|f| f.path().to_owned()).collect(),
            )?;
            Ok(list)
        }
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        "save" => {
            let name = step.name.ok_or(BAD)?;
            if name.is_empty() || name.contains(['/', '\\', ':']) || name == "." || name == ".." {
                return Err(BAD);
            }
            let Some(file) = rfd::AsyncFileDialog::new()
                .set_file_name(name)
                .save_file()
                .await
            else {
                return Ok(Value::Null);
            };
            let mut session = lock(&app)?;
            session.check(&nonce)?;
            Ok(json!(session.issue(file.path().to_owned(), true)?))
        }
        "import" | "export" => {
            let save = step.action == "export";
            let path = lock(&app)?.take(&nonce, &step.selection.ok_or(BAD)?, save)?;
            blocking(move || {
                let size = step.size.ok_or(BAD)?;
                if !save {
                    let value = store::import(&root, &path, size)?;
                    lock(&app)?.check(&nonce)?;
                    return Ok(value);
                }
                let hash = step.hash.ok_or(BAD)?;
                let source = store::object(&root, &hash)?;
                if !store::safe(&source)? {
                    return Err("missing");
                }
                let parent = path.parent().ok_or(BAD)?;
                for dir in parent.ancestors() {
                    if !store::safe(dir)? {
                        return Err(DISK);
                    }
                }
                let base = app.path().app_data_dir().map_err(|_| DISK)?;
                if parent
                    .canonicalize()
                    .map_err(|_| DISK)?
                    .starts_with(location::current(&app)?.canonicalize().map_err(|_| DISK)?)
                {
                    return Err(BAD);
                }
                if parent
                    .canonicalize()
                    .map_err(|_| DISK)?
                    .starts_with(base.canonicalize().map_err(|_| DISK)?)
                {
                    return Err(BAD);
                }
                let exists = store::safe(&path)?;
                let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|_| DISK)?;
                if store::copy_hash(File::open(source).map_err(|_| DISK)?, &mut tmp, size)? != hash
                {
                    return Err(BAD);
                }
                tmp.as_file().sync_all().map_err(|_| DISK)?;
                let session = lock(&app)?;
                session.check(&nonce)?;
                if exists && store::safe(&path)? {
                    tmp.persist(path)
                } else {
                    tmp.persist_noclobber(path)
                }
                .map_err(|_| DISK)?;
                Ok(Value::Null)
            })
            .await
        }
        _ => Err(BAD),
    }
}

#[test]
fn selection_scope() {
    let mut s = Session::default();
    let id = s
        .bind(("server".into(), "user".into(), "credential".into()))
        .unwrap();
    let key = s.issue("file".into(), false).unwrap();
    assert!(s.take("other", &key, false).is_err());
    assert!(s.take(&id, &key, false).is_ok());
    assert!(s.take(&id, &key, false).is_err());
    let key = s.issue("file".into(), false).unwrap();
    s.paths.get_mut(&key).unwrap().0 -= Duration::from_secs(181);
    assert!(s.take(&id, &key, false).is_err());
    s.revoke();
    assert!(s.check(&id).is_err());
}

#[test]
fn delayed_cleanup_preserves_new_binding() {
    let mut s = Session::default();
    s.login("server", Some("token"));
    let identity = ("server".to_owned(), "user".to_owned(), "token".to_owned());
    let first = s.begin_bind("server", "token").unwrap();
    let old = s.finish_bind(first, identity.clone()).unwrap();
    let next = s.begin_bind("server", "token").unwrap();
    let current = s.finish_bind(next, identity).unwrap();
    let selection = s.issue("file".into(), false).unwrap();
    s.revoke_context(&old);
    assert!(s.take(&current, &selection, false).is_ok());
    s.revoke_context(&current);
    assert!(s.check(&current).is_err());
}

#[test]
fn delayed_bind_cannot_replace_new_login() {
    let mut s = Session::default();
    s.login("server", Some("old"));
    let stale = s.begin_bind("server", "old").unwrap();
    s.login("server", Some("new"));
    assert!(s.begin_bind("server", "old").is_err());
    assert!(s.begin_bind("other", "new").is_err());
    let fresh = s.begin_bind("server", "new").unwrap();
    let nonce = s
        .finish_bind(fresh, ("server".into(), "new-user".into(), "new".into()))
        .unwrap();
    assert!(
        s.finish_bind(stale, ("server".into(), "old-user".into(), "old".into()))
            .is_err()
    );
    assert!(s.check(&nonce).is_ok());
    let pending = s.begin_bind("server", "new").unwrap();
    s.login("server", None);
    assert!(
        s.finish_bind(pending, ("server".into(), "new-user".into(), "new".into()))
            .is_err()
    );
    assert!(s.check(&nonce).is_err());
}

fn avatar_bytes(path: &Path) -> Result<Vec<u8>> {
    const MAX: u64 = 5 * 1024 * 1024;
    if !store::safe(path)? || !path.is_file() {
        return Err("selection");
    }
    let file = File::open(path).map_err(|_| DISK)?;
    if file.metadata().map_err(|_| DISK)?.len() > MAX {
        return Err("size");
    }
    let mut bytes = Vec::new();
    file.take(MAX + 1).read_to_end(&mut bytes).map_err(|_| DISK)?;
    if bytes.len() as u64 > MAX {
        return Err("size");
    }
    if !(bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.starts_with(&[255, 216, 255])
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12)==Some(b"WEBP"))) {
        return Err("format");
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn pick_avatar(app: tauri::AppHandle, context: String) -> Result<tauri::ipc::Response> {
    lock(&app)?.check(&context)?;
    #[cfg(any(target_os="macos",windows))]
    {
        let Some(file) = rfd::AsyncFileDialog::new()
            .add_filter("图片", &["png","jpg","jpeg","webp"])
            .pick_file().await else {
                return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
            };
        lock(&app)?.check(&context)?;
        let bytes = blocking(move || avatar_bytes(file.path())).await?;
        lock(&app)?.check(&context)?;
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(any(target_os="macos",windows)))]
    Err("selection")
}

#[test]
fn avatar_selection_bounds() {
    let dir=tempfile::tempdir().unwrap();
    let path=dir.path().join("test.png");
    fs::write(&path,b"<svg/>").unwrap();
    assert_eq!(avatar_bytes(&path),Err("format"));
    fs::write(&path,b"\x89PNG\r\n\x1a\n").unwrap();
    assert_eq!(avatar_bytes(&path).unwrap().len(),8);
    File::create(&path).unwrap().set_len(5*1024*1024+1).unwrap();
    assert_eq!(avatar_bytes(&path),Err("size"));
}

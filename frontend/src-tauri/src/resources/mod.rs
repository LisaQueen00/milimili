mod store;
#[cfg(test)]
mod tests;

use reqwest::{Client, Response, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use store::{BAD, DISK, Format, Result};
use tauri::Manager;
use uuid::Uuid;
use zeroize::Zeroizing;

#[derive(Default)]
pub struct DropSlot(pub Mutex<Option<(String, PathBuf)>>);

#[cfg(debug_assertions)]
pub fn select_file(slot: &DropSlot, path: PathBuf) -> Result<Value> {
    use ring::rand::{SecureRandom, SystemRandom};
    if !store::safe(&path)? || !path.is_file() { return Err("selection"); }
    let size = path.metadata().map_err(|_| DISK)?.len();
    let name = path.file_name().and_then(|n| n.to_str()).ok_or("selection")?;
    let mut bytes = [0;16];
    SystemRandom::new().fill(&mut bytes).map_err(|_|BAD)?;
    let selection = hex::encode(bytes);
    let preview = json!({"selection":selection,"name":name,"size":size});
    *slot.0.lock().map_err(|_|DISK)? = Some((selection,path));
    Ok(preview)
}

#[derive(Deserialize)]
pub struct Step {
    action: String,
    id: Option<String>,
    hash: Option<String>,
    size: Option<u64>,
    chunk: Option<u32>,
    key: Option<String>,
    progress: Option<u64>,
    selection: Option<String>,
}

fn client(server: &str) -> Result<Client> {
    let url = tauri::Url::parse(server).map_err(|_| BAD)?;
    if url.origin().ascii_serialization() != server
        || !(url.scheme() == "https"
            || url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost")))
    {
        return Err(BAD);
    }
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "network")
}

async fn response(req: reqwest::RequestBuilder) -> Result<Response> {
    let r = req.send().await.map_err(|_| "network")?;
    match r.status().as_u16() {
        200..=299 => Ok(r),
        401 | 403 => Err("auth"),
        404 | 410 => Err("expired"),
        422 => Err("limits"),
        408 | 429 | 500..=599 => Err("network"),
        _ => Err("resource"),
    }
}

async fn bytes(mut res: Response, limit: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    while let Some(part) = res.chunk().await.map_err(|_| "network")? {
        if part.len() > limit - data.len() {
            return Err(BAD);
        }
        data.extend_from_slice(&part);
    }
    Ok(data)
}

async fn metadata(req: reqwest::RequestBuilder) -> Result<Value> {
    serde_json::from_slice(&bytes(response(req).await?, 16384).await?).map_err(|_| BAD)
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(job).await.map_err(|_| DISK)?
}

#[tauri::command]
pub async fn resource_step(
    app: tauri::AppHandle,
    server: String,
    account: String,
    token: String,
    step: Step,
) -> Result<Value> {
    #[cfg(all(debug_assertions, any(target_os = "windows", target_os = "macos")))]
    if step.action == "pick" {
        let Some(file) = rfd::AsyncFileDialog::new().pick_file().await else {
            return Ok(Value::Null);
        };
        return select_file(&app.state::<DropSlot>(), file.path().to_owned());
    }
    let http = client(&server)?;
    let token = Zeroizing::new(token);
    let who = metadata(
        http.get(format!("{server}/auth/me"))
            .bearer_auth(token.as_str()),
    )
    .await?;
    if who["id"].as_str() != Some(&account) {
        return Err("auth");
    }
    let base = app.path().app_data_dir().map_err(|_| DISK)?;
    fs::create_dir_all(&base).map_err(|_| DISK)?;
    if !store::safe(&base)? {
        return Err(DISK);
    }
    let root = store::scope(&base, &server, &account)?;
    if step.action == "import" && cfg!(debug_assertions) {
        let path = {
            let slot = app.state::<DropSlot>();
            let mut selected = slot.0.lock().map_err(|_| DISK)?;
            if selected.as_ref().map(|(id,_)|id.as_str()) != step.selection.as_deref() {
                return Err("selection");
            }
            selected.take().ok_or("selection")?.1
        };
        return blocking(move || store::import(&root, &path, step.size.ok_or(BAD)?)).await;
    }
    execute(&http, &server, &token, &root, step).await
}

async fn execute(
    http: &Client,
    server: &str,
    token: &str,
    root: &Path,
    mut step: Step,
) -> Result<Value> {
    let url = format!("{server}/resources");
    let staging = store::dir(root, "staging")?;
    if step.action == "inventory" {
        store::sweep_temporary(root)?;
        store::sweep_temporary(&staging)?;
        let mut hashes = Vec::new();
        let mut staged = Vec::new();
        let objects = store::dir(root, "objects")?;
        for item in fs::read_dir(objects).map_err(|_| DISK)? {
            let path = item.map_err(|_| DISK)?.path();
            if !store::safe(&path)? || !path.is_dir() {
                continue;
            }
            for obj in fs::read_dir(path).map_err(|_| DISK)? {
                let name = obj
                    .map_err(|_| DISK)?
                    .file_name()
                    .to_string_lossy()
                    .into_owned();
                if name.len() == 64 {
                    hashes.push(name)
                }
            }
        }
        for item in fs::read_dir(&staging).map_err(|_| DISK)? {
            let name = item
                .map_err(|_| DISK)?
                .file_name()
                .to_string_lossy()
                .into_owned();
            if Uuid::parse_str(&name).is_ok() {
                staged.push(name)
            }
        }
        return Ok(json!({"hashes":hashes,"staged":staged}));
    }
    if step.action == "remove" {
        let path = store::object(root, step.hash.as_deref().ok_or(BAD)?)?;
        if store::safe(&path)? {
            fs::remove_file(path).map_err(|_| DISK)?
        }
        return Ok(Value::Null);
    }
    if step.action == "create" {
        let size = step.size.ok_or(BAD)?;
        let chunk = step.chunk.filter(|v| *v > 0).ok_or(BAD)? as u64;
        let length = size
            .checked_add(size.div_ceil(chunk).checked_mul(28).ok_or(BAD)?)
            .ok_or(BAD)?;
        return metadata(
            http.post(format!("{url}/uploads"))
                .bearer_auth(token)
                .json(&json!({"purpose":"attachment","size":size,"length":length})),
        )
        .await;
    }
    let id = Uuid::parse_str(step.id.as_deref().ok_or(BAD)?).map_err(|_| BAD)?;
    let url = format!("{url}/{id}");
    let path = staging.join(id.to_string());
    store::safe(&path)?;
    match step.action.as_str() {
        "discard" => {
            if store::safe(&path)? {
                fs::remove_file(path).map_err(|_| DISK)?
            }
            return Ok(Value::Null);
        }
        "cancel" => {
            response(http.delete(format!("{url}/upload")).bearer_auth(token)).await?;
            return Ok(Value::Null);
        }
        "ack" => {
            response(http.post(format!("{url}/ack")).bearer_auth(token)).await?;
            return Ok(Value::Null);
        }
        _ => {}
    }
    let hash = step.hash.ok_or(BAD)?;
    let dest = store::object(root, &hash)?;
    let size = step.size.ok_or(BAD)?;
    let key = Zeroizing::new(step.key.take().ok_or(BAD)?);
    let fmt = Format::new(id, size, step.chunk.ok_or(BAD)?, &key)?;
    let length = size + 28 * fmt.count() as u64;
    if step.action == "upload" {
        let info = metadata(http.get(format!("{url}/upload")).bearer_auth(token)).await?;
        if info["size"] != size
            || info["length"] != length
            || info["chunk_size"] != fmt.chunk
            || info["id"] != id.to_string()
        {
            return Err(BAD);
        }
        let offset = info["confirmed"].as_u64().ok_or(BAD)?;
        if offset == length {
            if info["state"] != "ready" {
                metadata(http.post(format!("{url}/complete")).bearer_auth(token)).await?;
            }
            return Ok(json!({"progress":size,"ready":true}));
        }
        let i = (offset / (fmt.chunk as u64 + 28)) as u32;
        if i >= fmt.count() || fmt.offset(i) != offset {
            return Err(BAD);
        }
        let block = blocking(move || {
            if offset > 0 && !store::safe(&path)? {
                return Err(BAD);
            }
            fmt.stage(&dest, &hash, &path)?;
            let mut file = File::open(&path).map_err(|_| DISK)?;
            file.seek(SeekFrom::Start(offset)).map_err(|_| DISK)?;
            let mut buf = vec![0; fmt.len(i) + 28];
            file.read_exact(&mut buf).map_err(|_| DISK)?;
            fmt.open(i, &mut buf.clone())?;
            Ok(buf)
        })
        .await?;
        let expected = offset + block.len() as u64;
        let saved = metadata(
            http.put(format!("{url}/chunks/{i}"))
                .bearer_auth(token)
                .body(block),
        )
        .await?;
        if saved["confirmed"] != expected {
            return Err(BAD);
        }
        return Ok(json!({"progress":expected-28*(i as u64+1)}));
    }
    if step.action != "download" {
        return Err(BAD);
    }
    let size_on_disk = if store::safe(&path)? {
        path.metadata().map_err(|_| DISK)?.len()
    } else {
        0
    };
    let stride = fmt.chunk as u64 + 28;
    if size_on_disk > length {
        return Err(BAD);
    }
    let count = if size_on_disk == length {
        fmt.count()
    } else {
        (size_on_disk / stride) as u32
    };
    if step.progress.is_none() || dest.exists() {
        let (verified, f) = blocking({
            let dest = dest.clone();
            let hash = hash.clone();
            let path = path.clone();
            move || {
                if store::verify(&dest, &hash, size)? {
                    return Ok((true, fmt));
                }
                if count > 0 {
                    let mut input = File::open(path).map_err(|_| DISK)?;
                    for i in 0..count {
                        let mut buf = vec![0; fmt.len(i) + 28];
                        input.read_exact(&mut buf).map_err(|_| DISK)?;
                        fmt.open(i, &mut buf)?;
                    }
                }
                Ok((false, fmt))
            }
        })
        .await?;
        if verified {
            return Ok(json!({"ready":true,"progress":size}));
        }
        return download_step(http, token, url, path, dest, hash, f, count).await;
    }
    download_step(http, token, url, path, dest, hash, fmt, count).await
}

#[allow(clippy::too_many_arguments)]
async fn download_step(
    http: &Client,
    token: &str,
    url: String,
    path: PathBuf,
    dest: PathBuf,
    hash: String,
    fmt: Format,
    i: u32,
) -> Result<Value> {
    let size = fmt.size;
    if i == fmt.count() {
        blocking(move || fmt.restore(&path, &dest, &hash)).await?;
        return Ok(json!({"ready":true,"progress":size}));
    }
    let start = fmt.offset(i);
    let n = fmt.len(i) + 28;
    let end = start + n as u64 - 1;
    let length = size + 28 * fmt.count() as u64;
    let res = response(
        http.get(format!("{url}/content"))
            .bearer_auth(token)
            .header(header::RANGE, format!("bytes={start}-{end}")),
    )
    .await?;
    if res.status() != StatusCode::PARTIAL_CONTENT
        || res
            .headers()
            .get(header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            != Some(format!("bytes {start}-{end}/{length}").as_str())
    {
        return Err(BAD);
    }
    let block = bytes(res, n).await?;
    blocking(move || {
        fmt.open(i, &mut block.clone())?;
        store::safe(&path)?;
        let mut out = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(path)
            .map_err(|_| DISK)?;
        out.set_len(start).map_err(|_| DISK)?;
        out.seek(SeekFrom::Start(start)).map_err(|_| DISK)?;
        out.write_all(&block)
            .and_then(|_| out.sync_all())
            .map_err(|_| DISK)?;
        Ok(json!({"progress":end+1-28*(i as u64+1)}))
    })
    .await
}

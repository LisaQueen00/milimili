use super::*;
use tauri::http::{Request, Response};
const LIMIT: u64 = 1024 * 1024;
fn mime(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(&[255, 216, 255]) {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WAVE") {
        Some("audio/wav")
    } else if b.starts_with(b"ID3")
        || (b.first() == Some(&255) && b.get(1).is_some_and(|v| v & 0xe0 == 0xe0))
    {
        Some("audio/mpeg")
    } else if b.get(4..8) == Some(b"ftyp") {
        Some(if b.get(8..11) == Some(b"M4A") {
            "audio/mp4"
        } else {
            "video/mp4"
        })
    } else {
        None
    }
}
fn range(header: &str, size: u64) -> Option<(u64, u64)> {
    let (left, right) = header.strip_prefix("bytes=")?.split_once('-')?;
    let start = if left.is_empty() {
        size.saturating_sub(right.parse().ok()?)
    } else {
        left.parse().ok()?
    };
    let end = if left.is_empty() || right.is_empty() {
        size.checked_sub(1)?
    } else {
        right.parse::<u64>().ok()?.min(size.checked_sub(1)?)
    };
    (start <= end).then(|| (start, end.min(start.saturating_add(LIMIT - 1))))
}

#[tauri::command]
pub async fn media_access(
    app: tauri::AppHandle,
    context: String,
    hash: String,
    size: u64,
) -> Result<Value> {
    let _access = location::ACCESS.read().await;
    let (server, user, _) = {
        let s = local::lock(&app)?;
        s.check(&context)?;
        s.identity.clone().ok_or("auth")?
    };
    let root = store::scope(&location::current(&app)?, &server, &user)?;
    let mut file = File::open(store::object(&root, &hash)?).map_err(|_| DISK)?;
    if size == 0 || file.metadata().map_err(|_| DISK)?.len() != size {
        return Err(BAD);
    }
    let mut b = [0; 32];
    let n = file.read(&mut b).map_err(|_| DISK)?;
    let kind = mime(&b[..n]).ok_or(BAD)?;
    let mut s = local::lock(&app)?;
    s.check(&context)?;
    if s.media.len() >= 128 {
        return Err("limits");
    }
    let id = local::random()?;
    s.media.insert(id.clone(), (hash, size, kind));
    Ok(json!({"id":id,"mime":kind}))
}
#[tauri::command]
pub fn media_release(app: tauri::AppHandle, id: String) -> Result<()> {
    local::lock(&app)?.media.remove(&id);
    Ok(())
}

pub async fn serve(app: tauri::AppHandle, req: Request<Vec<u8>>) -> Result<Response<Vec<u8>>> {
    let _access = location::ACCESS.read().await;
    if !matches!(req.method().as_str(), "GET" | "HEAD") {
        return Err(BAD);
    }
    let id = req.uri().path().strip_prefix('/').ok_or(BAD)?;
    let ((server, user, _), (hash, size, kind)) = {
        let s = local::lock(&app)?;
        (
            s.identity.clone().ok_or(BAD)?,
            s.media.get(id).cloned().ok_or(BAD)?,
        )
    };
    let root = store::scope(&location::current(&app)?, &server, &user)?;
    let mut file = File::open(store::object(&root, &hash)?).map_err(|_| DISK)?;
    if file.metadata().map_err(|_| DISK)?.len() != size {
        return Err(BAD);
    }
    let mut res = Response::builder()
        .header("Content-Type", kind)
        .header("Accept-Ranges", "bytes")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("Cache-Control", "no-store")
        .header("Access-Control-Allow-Origin", "*");
    let (start, end) = if let Some(h) = req.headers().get("Range") {
        let Some((a, b)) = range(h.to_str().map_err(|_| BAD)?, size) else {
            return res
                .status(416)
                .header("Content-Range", format!("bytes */{size}"))
                .body(vec![])
                .map_err(|_| BAD);
        };
        res = res
            .status(206)
            .header("Content-Range", format!("bytes {a}-{b}/{size}"));
        (a, b)
    } else if size > LIMIT && req.method() != "HEAD" {
        res = res
            .status(206)
            .header("Content-Range", format!("bytes 0-{}/{size}", LIMIT - 1));
        (0, LIMIT - 1)
    } else {
        (0, size - 1)
    };
    let mut data = vec![];
    if req.method() == "GET" {
        file.seek(SeekFrom::Start(start)).map_err(|_| DISK)?;
        data.resize((end - start + 1) as usize, 0);
        file.read_exact(&mut data).map_err(|_| DISK)?;
    }
    let s = local::lock(&app)?;
    if !s.media.contains_key(id) {
        return Err(BAD);
    }
    res.header("Content-Length", end - start + 1)
        .body(data)
        .map_err(|_| BAD)
}

#[test]
fn media_bounds() {
    assert_eq!(range("bytes=10-", 5000000), Some((10, 10 + LIMIT - 1)));
    assert_eq!(range("bytes=-4", 20), Some((16, 19)));
    assert_eq!(range("bytes=1-2", 20), Some((1, 2)));
    for bad in ["bytes=1-2,4-5", "bytes=4-1", "bytes=20-", "bytes=-0"] {
        assert!(range(bad, 20).is_none())
    }
    assert_eq!(mime(b"<svg onload='x'>"), None);
    assert_eq!(mime(b"<html>"), None);
    assert_eq!(mime(b"RIFF0000WAVE"), Some("audio/wav"));
}

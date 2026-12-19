use keyring::{Entry, Error};
use ring::{
    digest,
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde_json::{Value, json};
use zeroize::Zeroizing;

type Result<T> = std::result::Result<T, &'static str>;
fn sha(bytes: &[u8]) -> String {
    hex::encode(digest::digest(&digest::SHA256, bytes))
}
fn key(server: &str, create: bool) -> Result<Ed25519KeyPair> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| "keyring")?;
    let entry = Entry::new("moe.lisaqueen.milimili.ed25519", &sha(server.as_bytes()))
        .map_err(|_| "keyring")?;
    match entry.get_password() {
        Ok(value) => {
            let encoded = Zeroizing::new(value);
            let bytes = Zeroizing::new(hex::decode(encoded.as_bytes()).map_err(|_| "keyring")?);
            Ed25519KeyPair::from_pkcs8(&bytes).map_err(|_| "keyring")
        }
        Err(Error::NoEntry) if create => {
            let doc =
                Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "keyring")?;
            let text = Zeroizing::new(hex::encode(doc.as_ref()));
            entry.set_password(&text).map_err(|_| "keyring")?;
            Ed25519KeyPair::from_pkcs8(doc.as_ref()).map_err(|_| "keyring")
        }
        Err(Error::NoEntry) => Err("client_key_missing"),
        Err(_) => Err("keyring"),
    }
}

#[tauri::command]
pub fn client_public_key(server: String) -> Result<String> {
    crate::resources::client(&server)?;
    Ok(hex::encode(key(&server, true)?.public_key().as_ref()))
}
fn sign(
    pair: &Ed25519KeyPair,
    nonce: &str,
    token: &str,
    method: &str,
    target: &str,
    span: &str,
    hash: &str,
) -> Result<String> {
    for value in [nonce, hash] {
        if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("auth");
        }
    }
    if [method, target, span]
        .iter()
        .any(|s| !s.is_ascii() || s.contains(['\r', '\n']))
    {
        return Err("auth");
    }
    let digest = sha(token.as_bytes());
    let message = [
        "milimili-client-v1",
        nonce,
        &digest,
        method,
        target,
        span,
        hash,
    ]
    .join("\n");
    Ok(format!(
        "{}.{}",
        nonce,
        hex::encode(pair.sign(message.as_bytes()).as_ref())
    ))
}

pub async fn proof(
    server: &str,
    token: &str,
    method: &str,
    target: &str,
    span: &str,
    hash: &str,
) -> Result<String> {
    let client = crate::resources::client(server)?;
    let res = client
        .post(format!("{server}/auth/challenge"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "network")?;
    match res.status().as_u16() {
        200 => (),
        401 | 403 => return Err("auth"),
        404 | 405 => return Err("client_upgrade_required"),
        _ => return Err("network"),
    }
    let data: Value = res.json().await.map_err(|_| "network")?;
    let nonce = data["challenge"].as_str().ok_or("auth")?;
    let origin = server.to_owned();
    let pair = tokio::task::spawn_blocking(move || key(&origin, false))
        .await
        .map_err(|_| "keyring")??;
    sign(&pair, nonce, token, method, target, span, hash)
}

#[tauri::command]
pub async fn client_proof(
    server: String,
    token: String,
    method: String,
    target: String,
    hash: String,
) -> Result<String> {
    proof(&server, &token, &method, &target, "", &hash).await
}

pub async fn socket(server: &str, token: &str, protocol: u8) -> Result<Value> {
    let signature = proof(
        server,
        token,
        "SOCKET",
        &protocol.to_string(),
        "",
        &sha(&[]),
    )
    .await?;
    Ok(json!({"token":token,"protocol_version":protocol,"proof":signature}))
}

pub async fn send(builder: reqwest::RequestBuilder) -> Result<reqwest::Response> {
    let (client, request) = builder.build_split();
    let mut req = request.map_err(|_| "network")?;
    let server = req.url().origin().ascii_serialization();
    let token = req
        .headers()
        .get("authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .ok_or("auth")?;
    let span = req
        .headers()
        .get("range")
        .map(|v| v.to_str().map_err(|_| "auth"))
        .transpose()?
        .unwrap_or("");
    let body = match req.body() {
        Some(b) => b.as_bytes().ok_or("auth")?,
        None => &[],
    };
    let target = &req.url().as_str()[server.len()..];
    let signature = proof(
        &server,
        token,
        req.method().as_str(),
        target,
        span,
        &sha(body),
    )
    .await?;
    req.headers_mut()
        .insert("x-client-proof", signature.parse().map_err(|_| "auth")?);
    client.execute(req).await.map_err(|_| "network")
}

#[test]
fn client_proof_vector() {
    use ring::signature::{ED25519, UnparsedPublicKey};
    let seed: Vec<u8> = (0..32).collect();
    let pair = Ed25519KeyPair::from_seed_unchecked(&seed).unwrap();
    assert_eq!(
        hex::encode(pair.public_key().as_ref()),
        "03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8"
    );
    let proof = sign(
        &pair,
        &"ab".repeat(32),
        "test-token",
        "GET",
        "/auth/me",
        "",
        &sha(&[]),
    )
    .unwrap();
    let expected = "5c653b7c6f072212ca2683ab9ea3f428b841e0a31e2f94ecb794506ebb6de33a53de81bc8674cc8c96f67f4aaccbdc4c108d33b56a28ccdf2a914e4f63fa1b02";
    assert_eq!(proof, format!("{}.{}", "ab".repeat(32), expected));
    UnparsedPublicKey::new(&ED25519,pair.public_key().as_ref()).verify(b"milimili-client-v1\nabababababababababababababababababababababababababababababababab\n4c5dc9b7708905f77f5e5d16316b5dfb425e68cb326dcd55a860e90a7707031e\nGET\n/auth/me\n\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",&hex::decode(expected).unwrap()).unwrap();
}

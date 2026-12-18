use crate::resources::local;
use keyring::{Entry, Error};

const SERVICE: &str = "moe.lisaqueen.milimili";

fn credential_entry(server_url: &str) -> Result<Entry, String> {
    if !server_url.starts_with("https://") && !server_url.starts_with("http://") {
        return Err("Invalid server URL".into());
    }

    Entry::new(SERVICE, server_url).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn credential_save(
    app: tauri::AppHandle,
    server_url: String,
    token: String,
) -> Result<(), String> {
    if token.trim().is_empty() {
        return Err("Empty session token".into());
    }

    let mut session = local::lock(&app)?;
    credential_entry(&server_url)?
        .set_password(&token)
        .map_err(|error| error.to_string())?;
    session.login(&server_url, Some(&token));
    Ok(())
}

#[tauri::command]
pub fn credential_load(
    app: tauri::AppHandle,
    server_url: String,
) -> Result<Option<String>, String> {
    let entry = credential_entry(&server_url)?;

    let mut session = local::lock(&app)?;
    let token = match entry.get_password() {
        Ok(token) => Some(token),
        Err(Error::NoEntry) => None,
        Err(error) => return Err(error.to_string()),
    };
    session.login(&server_url, token.as_deref());
    Ok(token)
}

#[tauri::command]
pub fn credential_delete(app: tauri::AppHandle, server_url: String) -> Result<(), String> {
    let mut session = local::lock(&app)?;
    session.login(&server_url, None);
    let entry = credential_entry(&server_url)?;
    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

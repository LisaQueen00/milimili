use keyring::{Entry, Error};

const SERVICE: &str = "moe.lisaqueen.milimili";

fn credential_entry(server_url: &str) -> Result<Entry, String> {
    if !server_url.starts_with("https://") && !server_url.starts_with("http://") {
        return Err("Invalid server URL".into());
    }

    Entry::new(SERVICE, server_url).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn credential_save(server_url: String, token: String) -> Result<(), String> {
    if token.trim().is_empty() {
        return Err("Empty session token".into());
    }

    credential_entry(&server_url)?
        .set_password(&token)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn credential_load(server_url: String) -> Result<Option<String>, String> {
    let entry = credential_entry(&server_url)?;

    match entry.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn credential_delete(server_url: String) -> Result<(), String> {
    let entry = credential_entry(&server_url)?;

    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

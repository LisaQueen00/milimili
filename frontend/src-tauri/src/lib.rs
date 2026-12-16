mod credentials;
mod realtime;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .manage(realtime::RealtimeState::default())
        .invoke_handler(tauri::generate_handler![
            realtime::realtime_connect,
            realtime::realtime_disconnect,
            realtime::realtime_emit_with_ack,
            credentials::credential_save,
            credentials::credential_load,
            credentials::credential_delete,
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

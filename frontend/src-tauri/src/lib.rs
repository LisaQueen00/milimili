mod credentials;
mod realtime;
mod resources;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .manage(realtime::RealtimeState::default())
        .manage(resources::DropSlot::default())
        .on_window_event(|_view, _event| {
            #[cfg(debug_assertions)]
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = _event {
                use tauri::{Emitter, Manager};
                let result = match paths.as_slice() {
                    [file] => resources::select_file(&_view.state::<resources::DropSlot>(),file.clone()),
                    _ => Err("selection"),
                };
                let _ = _view.emit_to(_view.label(), "milimili:file-selected", result);
            }
        })
        .invoke_handler(tauri::generate_handler![
            resources::resource_step,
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

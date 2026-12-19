mod credentials;
mod proof;
mod realtime;
mod resources;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .manage(realtime::RealtimeState::default())
        .manage(resources::local::Local::default())
        .on_window_event(|view, event| {
            use tauri::{Emitter, Manager};
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) =
                event
            {
                if let Ok(mut s) = resources::local::lock(view.app_handle()) {
                    let nonce = s.nonce.clone();
                    if nonce.is_empty() {
                        return;
                    }
                    let files = s.select(&nonce, paths.clone());
                    let _ = view.emit_to(
                        view.label(),
                        "milimili:attachments",
                        (&nonce, files, position),
                    );
                }
            }
        })
        .register_asynchronous_uri_scheme_protocol("milimedia", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let response = resources::media::serve(app, request)
                    .await
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(404)
                            .body(Vec::<u8>::new())
                            .unwrap()
                    });
                responder.respond(response);
            });
        })
        .invoke_handler(tauri::generate_handler![
            resources::media::media_access,
            resources::media::media_release,
            resources::location::attachment_storage,
            proof::client_public_key,
            proof::client_proof,
            resources::local::pick_avatar,
            resources::local::paste_image,
            resources::local::revoke_files,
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

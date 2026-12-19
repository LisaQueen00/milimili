use futures_util::FutureExt;
use rust_socketio::{
    Payload, TransportType,
    asynchronous::{Client, ClientBuilder, ReconnectSettings},
};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{Mutex, oneshot};
use tokio::time::timeout;

#[derive(Default)]
pub struct RealtimeState {
    client: Mutex<Option<Client>>,
}

fn normalize_payload(payload: Payload) -> Value {
    match payload {
        Payload::Text(mut values) => {
            if values.len() == 1 {
                values.remove(0)
            } else {
                Value::Array(values)
            }
        }
        _ => Value::Null,
    }
}

fn normalize_ack(payload: Payload) -> Value {
    let value = normalize_payload(payload);

    match value {
        Value::Array(mut values) if values.len() == 1 => values.remove(0),
        value => value,
    }
}

fn emit_event(app: &AppHandle, connection_id: u64, event: &str, data: Value) {
    let _ = app.emit(
        "milimili:realtime",
        json!({
            "connectionId": connection_id,
            "event": event,
            "data": data
        }),
    );
}

#[tauri::command]
pub async fn realtime_connect(
    app: AppHandle,
    state: State<'_, RealtimeState>,
    server_url: String,
    token: String,
    protocol: u8,
    connection_id: u64,
) -> Result<(), String> {
    if token.is_empty() {
        return Err("Missing session token".into());
    }

    let url = tauri::Url::parse(&server_url).map_err(|_| "Invalid server URL".to_string())?;

    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err("Invalid server URL".into());
    }

    if url.scheme() == "http" && !matches!(url.host_str(), Some("localhost" | "127.0.0.1")) {
        return Err("Remote servers require HTTPS".into());
    }

    let mut current = state.client.lock().await;

    if let Some(previous) = current.take() {
        let _ = previous.disconnect().await;
    }

    let auth = crate::proof::socket(&server_url, &token, protocol).await?;
    let mut builder = ClientBuilder::new(server_url.clone())
        .namespace("/")
        .transport_type(TransportType::Websocket)
        .auth(auth)
        .reconnect(true)
        .reconnect_on_disconnect(false)
        .reconnect_delay(1000, 5000);

    let reconnect_app = app.clone();

    builder = builder.on_reconnect(move || {
        let app = reconnect_app.clone();
        let server = server_url.clone();
        let token = token.clone();

        async move {
            emit_event(&app, connection_id, "reconnect_attempt", Value::Null);

            let mut settings = ReconnectSettings::new();
            settings.auth(
                crate::proof::socket(&server, &token, protocol)
                    .await
                    .unwrap_or(Value::Null),
            );
            settings
        }
        .boxed()
    });

    let events = [
        ("open", "connect"),
        ("close", "disconnect"),
        ("error", "connect_error"),
        ("conversation:event", "conversation:event"),
        ("conversation:updated", "conversation:updated"),
        ("message:delivered", "message:delivered"),
        ("session:revoked", "session:revoked"),
    ];

    for (native_event, frontend_event) in events {
        let app = app.clone();

        builder = builder.on(native_event, move |payload: Payload, _: Client| {
            let app = app.clone();

            async move {
                emit_event(
                    &app,
                    connection_id,
                    frontend_event,
                    normalize_payload(payload),
                );
            }
            .boxed()
        });
    }

    let client = builder.connect().await.map_err(|error| error.to_string())?;

    *current = Some(client);

    Ok(())
}

#[tauri::command]
pub async fn realtime_disconnect(state: State<'_, RealtimeState>) -> Result<(), String> {
    let mut current = state.client.lock().await;

    if let Some(client) = current.take() {
        client
            .disconnect()
            .await
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn realtime_emit_with_ack(
    state: State<'_, RealtimeState>,
    event: String,
    payload: Value,
    timeout_ms: u64,
) -> Result<Value, String> {
    if !matches!(event.as_str(), "conversation:send" | "message:ack") {
        return Err("Unsupported realtime event".into());
    }

    let client = {
        let current = state.client.lock().await;

        current.as_ref().cloned().ok_or("Socket is not connected")?
    };

    let duration = Duration::from_millis(timeout_ms.clamp(100, 30000));

    let (sender, receiver) = oneshot::channel::<Value>();

    let sender = Arc::new(StdMutex::new(Some(sender)));

    timeout(duration, async move {
        client
            .emit_with_ack(event, payload, duration, move |ack: Payload, _: Client| {
                let sender = sender.clone();

                async move {
                    if let Ok(mut sender) = sender.lock() {
                        if let Some(sender) = sender.take() {
                            let _ = sender.send(normalize_ack(ack));
                        }
                    }
                }
                .boxed()
            })
            .await
            .map_err(|error| error.to_string())?;

        receiver.await.map_err(|_| "ACK channel closed".to_string())
    })
    .await
    .map_err(|_| "Socket ACK timeout".to_string())?
}

use futures_util::FutureExt;
use rust_socketio::{
    Payload, TransportType,
    asynchronous::{Client, ClientBuilder},
};
use serde_json::json;
use std::io::{self, Write};
use std::time::Duration;

async fn probe() -> Result<(), Box<dyn std::error::Error>> {
    let server = std::env::var("MILIMILI_SERVER")?;
    let token = std::env::var("MILIMILI_TOKEN")?;
    let conversation_id = std::env::var("MILIMILI_CONVERSATION_ID")?;

    println!("[INFO] Connecting to {server}");

    let socket = ClientBuilder::new(server)
        .namespace("/")
        .transport_type(TransportType::Websocket)
        .auth(json!({
            "token": token
        }))
        .reconnect(true)
        .reconnect_on_disconnect(false)
        .reconnect_delay(1000, 5000)
        .on("open", |_: Payload, _: Client| {
            async move {
                println!("[EVENT] open");
            }
            .boxed()
        })
        .on("error", |payload: Payload, _: Client| {
            async move {
                println!("[EVENT] error: {payload:?}");
            }
            .boxed()
        })
        .on("close", |_: Payload, _: Client| {
            async move {
                println!("[EVENT] close");
            }
            .boxed()
        })
        .on("conversation:event", |payload: Payload, client: Client| {
            async move {
                println!("[EVENT] conversation:event");
                println!("{payload:?}");

                if let Payload::Text(values) = payload {
                    if let Some(message_id) = values
                        .first()
                        .and_then(|value| value.get("id"))
                        .and_then(|value| value.as_str())
                    {
                        let result = client
                            .emit_with_ack(
                                "message:ack",
                                json!({
                                    "message_id": message_id
                                }),
                                Duration::from_secs(10),
                                |ack: Payload, _: Client| {
                                    async move {
                                        println!("[ACK] message:ack: {ack:?}");
                                    }
                                    .boxed()
                                },
                            )
                            .await;

                        if let Err(error) = result {
                            eprintln!("[ERROR] Receipt failed: {error}");
                        }
                    }
                }
            }
            .boxed()
        })
        .on("message:delivered", |payload: Payload, _: Client| {
            async move {
                println!("[EVENT] message:delivered");
                println!("{payload:?}");
            }
            .boxed()
        })
        .connect()
        .await?;

    println!("[INFO] Connection initialized");
    println!("[INFO] Enter a message to send");
    println!("[INFO] Enter /quit to disconnect");

    loop {
        print!("> ");
        io::stdout().flush()?;

        let mut input = String::new();

        if io::stdin().read_line(&mut input)? == 0 {
            break;
        }

        let content = input.trim();

        if content == "/quit" {
            break;
        }

        if content.is_empty() {
            continue;
        }

        let client_message_id = std::process::Command::new("uuidgen").output()?;

        if !client_message_id.status.success() {
            return Err("uuidgen failed".into());
        }

        let client_message_id = String::from_utf8(client_message_id.stdout)?;

        socket
            .emit_with_ack(
                "conversation:send",
                json!({
                    "client_message_id": client_message_id
                        .trim()
                        .to_lowercase(),
                    "conversation_id": conversation_id,
                    "type": "text",
                    "content": content
                }),
                Duration::from_secs(10),
                |ack: Payload, _: Client| {
                    async move {
                        println!("[ACK] conversation:send: {ack:?}");
                    }
                    .boxed()
                },
            )
            .await?;
    }

    socket.disconnect().await?;

    println!("[INFO] Disconnected");

    Ok(())
}

fn main() {
    if let Err(error) = tauri::async_runtime::block_on(probe()) {
        eprintln!("[ERROR] {error}");
        std::process::exit(1);
    }
}

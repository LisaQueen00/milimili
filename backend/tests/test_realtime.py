import asyncio
from getpass import getpass

import aiohttp
import socketio
from uuid import uuid4

import os

BASE_URL = os.getenv(
    "MILIMILI_BASE_URL",
    "http://127.0.0.1:8000",
)

ORIGIN = os.getenv(
    "MILIMILI_ORIGIN",
    "http://localhost:5173",
)
async def main():
    username = input("Username: ")
    password = getpass("Password: ")

    async with aiohttp.ClientSession(
        headers={"Origin": ORIGIN},
    ) as http:

        async with http.post(
            f"{BASE_URL}/auth/login",
            json={
                "username": username,
                "password": password,
            },
        ) as response:
            response.raise_for_status()
            user = await response.json()
            token = response.cookies["milimili_session"].value

        headers = {
            "Cookie": f"milimili_session={token}",
        }

        client = socketio.AsyncClient(http_session=http)

        @client.on("conversation:event")
        async def receive_event(data):
            print(f"\n[Received] {data}")

            if data["sender_id"] == str(user["id"]):
                return

            result = await client.call(
                "message:ack",
                {
                    "message_id": data["id"],
                },
                timeout=5,
            )

            print(f"\n[Receipt ACK] {result}")

        @client.on("message:delivered")
        async def receive_delivery_status(data):
            print(f"\n[Delivered] {data}")

        try:
            await client.connect(
                BASE_URL,
                headers=headers,
                transports=["websocket"],
            )

            print(f"Connected as: {user['username']}")

            async with http.get(
                f"{BASE_URL}/conversations",
                headers=headers,
            ) as response:
                response.raise_for_status()
                conversations = await response.json()

            print("\nAvailable conversations:")

            for conversation in conversations:
                print(conversation)

            conversation_id = await asyncio.to_thread(
                input,
                "\nConversation ID: ",
            )

            last_payload = None

            while client.connected:
                content = await asyncio.to_thread(
                    input,
                    "Message: ",
                )

                if content == "/exit":
                    break

                if content == "/retry":
                    if last_payload is None:
                        print("No message to retry")
                        continue

                    payload = last_payload

                elif content == "/conflict":
                    if last_payload is None:
                        print("No message to retry")
                        continue

                    payload = {
                        **last_payload,
                        "content": last_payload["content"] + "!",
                    }

                else:
                    payload = {
                        "client_message_id": str(uuid4()),
                        "conversation_id": conversation_id,
                        "content": content,
                    }

                    last_payload = payload

                result = await client.call(
                    "conversation:send",
                    payload,
                    timeout=5,
                )

                print(f"[Server ACK] {result}")

        finally:
            if client.connected:
                await client.disconnect()

            await http.post(
                f"{BASE_URL}/auth/logout",
                headers=headers,
            )


asyncio.run(main())
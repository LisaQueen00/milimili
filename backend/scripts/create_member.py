import asyncio
import os
from getpass import getpass

import aiohttp


BASE_URL = os.getenv(
    "MILIMILI_BASE_URL",
    "http://127.0.0.1:8000",
).rstrip("/")


async def main():
    print(f"Server: {BASE_URL}")

    admin_username = input("Administrator username: ")
    admin_password = getpass("Administrator password: ")

    username = input("New member username: ")
    display_name = input("New member display name: ")
    password = getpass("New member password: ")
    confirm = getpass("Confirm member password: ")

    if password != confirm:
        print("Passwords do not match.")
        return

    if len(password) < 12:
        print("Password must contain at least 12 characters.")
        return

    async with aiohttp.ClientSession(
        cookie_jar=aiohttp.DummyCookieJar(),
    ) as client:

        async with client.post(
            f"{BASE_URL}/auth/login",
            json={
                "username": admin_username,
                "password": admin_password,
                "auth_mode": "bearer",
                "management": True,
            },
        ) as response:
            if response.status != 200:
                print(f"Login failed: HTTP {response.status}")
                return

            data = await response.json()
            token = data["token"]

        headers = {
            "Authorization": f"Bearer {token}",
        }

        try:
            async with client.post(
                f"{BASE_URL}/users",
                headers=headers,
                json={
                    "username": username,
                    "display_name": display_name,
                    "password": password,
                },
            ) as response:

                if response.status != 201:
                    print(
                        f"Creation failed: HTTP {response.status}"
                    )
                    return

                member = await response.json()

                print("\n===== MEMBER CREATED =====")
                for key, value in member.items():
                    print(f"{key}: {value}")

        finally:
            async with client.post(
                f"{BASE_URL}/auth/logout",
                headers=headers,
            ) as response:
                if response.status != 200:
                    print("Warning: administrator session logout failed.")


if __name__ == "__main__":
    asyncio.run(main())
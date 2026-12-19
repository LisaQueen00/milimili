import hashlib
import json
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import asyncio
import os
import re
from urllib.parse import urlsplit
from getpass import getpass

import aiohttp


def validate_server(value: str) -> str:
    if any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError
    if any(c in value for c in "@?#%\\"):
        raise ValueError
    url = urlsplit(value)
    if (url.scheme not in {"https", "http"} or not url.hostname
            or url.path not in {"", "/"} or url.port == 0
            or not re.fullmatch(r"(?:[\w.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]+)?", url.netloc)):
        raise ValueError
    if url.scheme == "http" and url.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError
    return f"{url.scheme}://{url.netloc}"


async def main():
    try:
        base_url = validate_server(os.getenv("MILIMILI_BASE_URL", "http://127.0.0.1:8000"))
    except ValueError:
        raise SystemExit("Invalid server origin. Use HTTPS or explicit loopback HTTP without credentials.") from None
    print(f"Server: {base_url}")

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

    signing_key = Ed25519PrivateKey.generate()
    async with aiohttp.ClientSession(
        cookie_jar=aiohttp.DummyCookieJar(),
    ) as client:

        async with client.post(
            f"{base_url}/auth/login", allow_redirects=False,
            json={
                "username": admin_username,
                "password": admin_password,
                "auth_mode": "bearer",
                "management": True,
                "client_key": signing_key.public_key().public_bytes_raw().hex(),
            },
        ) as response:
            if response.status != 200:
                print(f"Login failed: HTTP {response.status}")
                return

            data = await response.json()
            token = data["token"]

        async def signed(path, body=b""):
            headers = {"Authorization": f"Bearer {token}"}
            async with client.post(base_url+"/auth/challenge", headers=headers,
                                   allow_redirects=False) as challenge:
                if challenge.status != 200:
                    raise SystemExit(f"Challenge failed: HTTP {challenge.status}")
                nonce = (await challenge.json())["challenge"]
            value = "\n".join(("milimili-client-v1", nonce, hashlib.sha256(token.encode()).hexdigest(),
                               "POST", path, "", hashlib.sha256(body).hexdigest()))
            headers["X-Client-Proof"] = nonce + "." + signing_key.sign(value.encode()).hex()
            headers["Content-Type"] = "application/json"
            return headers

        try:
            body = json.dumps(dict(username=username, display_name=display_name, password=password)).encode()
            async with client.post(base_url+"/users", headers=await signed("/users", body),
                                   data=body, allow_redirects=False) as response:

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
                f"{base_url}/auth/logout",
                headers=await signed("/auth/logout"), allow_redirects=False,
            ) as response:
                if response.status != 200:
                    print("Warning: administrator session logout failed.")


if __name__ == "__main__":
    asyncio.run(main())

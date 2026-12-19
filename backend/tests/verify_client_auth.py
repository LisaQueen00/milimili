"""Black-box M6.7 acceptance against the local development server only."""
import argparse
import asyncio
import hashlib
import json
import secrets
import sys
from dataclasses import dataclass
from getpass import getpass
from uuid import UUID, uuid4

import httpx
import socketio
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

BASE = "http://127.0.0.1:8000"
ME = "/auth/me"


class CheckFailed(Exception):
    pass


def check(label, actual, expected):
    passed = actual == expected
    print(f"{'PASS' if passed else 'FAIL'}  {label}  实际 {actual}  预期 {expected}", flush=True)
    return passed


def require(response, expected, label):
    if response.status_code != expected:
        check(label, response.status_code, expected)
        raise CheckFailed


@dataclass(repr=False)
class Client:
    http: httpx.AsyncClient
    token: str
    key: Ed25519PrivateKey
    uid: UUID
    role: str

    @classmethod
    async def login(cls, http, username, password):
        key = Ed25519PrivateKey.generate()
        response = await http.post("/auth/login", json={
            "username": username, "password": password, "auth_mode": "bearer",
            "client_type": "native", "device_name": "M6.7 acceptance",
            "installation_id": str(uuid4()), "client_key": key.public_key().public_bytes_raw().hex(),
        })
        require(response, 200, "登录")
        data = response.json()
        return cls(http, data["token"], key, UUID(data["id"]), data["role"])

    def bearer(self):
        return {"Authorization": "Bearer " + self.token}

    async def challenge(self):
        return await self.http.post("/auth/challenge", headers=self.bearer())

    async def proof(self, method, path, body=b"", key=None):
        response = await self.challenge()
        require(response, 200, "申请挑战")
        nonce = response.json()["challenge"]
        text = "\n".join(["milimili-client-v1", nonce, hashlib.sha256(self.token.encode()).hexdigest(),
                          method, path, "", hashlib.sha256(body).hexdigest()])
        return nonce + "." + (key or self.key).sign(text.encode("ascii")).hex()

    async def request(self, method, path, *, proof=None, data=None):
        body = b"" if data is None else json.dumps(data).encode()
        headers = self.bearer()
        headers["X-Client-Proof"] = proof or await self.proof(method, path, body)
        if data is not None:
            headers["Content-Type"] = "application/json"
        return await self.http.request(method, path, headers=headers, content=body)


async def handshake(client, protocol, signed):
    sio = socketio.AsyncClient(reconnection=False, request_timeout=5)
    auth = {"token": client.token, "protocol_version": protocol}
    if signed:
        auth["proof"] = await client.proof("SOCKET", str(protocol))
    rejected = False

    @sio.event
    async def connect_error(data):
        nonlocal rejected
        rejected = isinstance(data, dict) and data.get("message") == "client_upgrade_required"

    try:
        await sio.connect(BASE, auth=auth, transports=["websocket"], wait_timeout=5)
        return "连接成功"
    except socketio.exceptions.ConnectionError:
        return "认证拒绝" if rejected else "连接异常或其他拒绝"
    finally:
        await sio.disconnect()


async def exercise(http, admin, protocol):
    if admin.role != "super_admin":
        print("FAIL  需要开发环境超级管理员，未创建测试账户")
        return False
    name = "m67_" + secrets.token_hex(10)
    password = secrets.token_urlsafe(32)
    created = await admin.request("POST", "/users", data={
        "username": name, "display_name": "M6.7 acceptance", "password": password,
    })
    require(created, 201, "创建临时账户")
    member = created.json()
    uid = UUID(member["id"])
    if member["username"] != name or uid == admin.uid or member["role"] != "member":
        raise CheckFailed
    print(f"本次临时账户 {name}  {uid}", flush=True)
    user = None
    removed = False
    try:
        user = await Client.login(http, name, password)
        if user.uid != uid:
            raise CheckFailed
        response = await http.get(ME, headers=user.bearer())
        passed = check("仅 Token", response.status_code, 401)
        wrong = await user.proof("GET", ME, key=Ed25519PrivateKey.generate())
        response = await user.request("GET", ME, proof=wrong)
        passed &= check("不匹配私钥", response.status_code, 401)
        proof = await user.proof("GET", ME)
        response = await user.request("GET", ME, proof=proof)
        passed &= check("合法证明", response.status_code, 200)
        if response.status_code == 200:
            passed &= check("返回账户", UUID(response.json()["id"]) == uid, True)
        replay = await user.request("GET", ME, proof=proof)
        passed &= check("重放同一证明", replay.status_code, 401)
        passed &= check("Socket.IO 合法证明", await handshake(user, protocol, True), "连接成功")
        passed &= check("Socket.IO 仅 Token", await handshake(user, protocol, False), "认证拒绝")
        # Use a fresh, never-consumed proof to distinguish revocation from replay.
        held = await user.proof("GET", ME)
    finally:
        try:
            result = await admin.request("DELETE", f"/users/{uid}")
            removed = check("注销临时账户", result.status_code, 204)
        finally:
            if not removed:
                print(f"FAIL  请核查临时账户 {name} 的注销状态")
                if user and user.uid == uid:
                    await user.request("POST", "/auth/logout")
    if not removed:
        return False
    result = await user.request("GET", ME, proof=held)
    passed &= check("注销后使用原密钥的未用证明", result.status_code, 401)
    passed &= check("注销后用原 Token 申请新挑战", (await user.challenge()).status_code, 401)
    return passed


async def main(args):
    print(f"开发 Backend {BASE}")
    async with httpx.AsyncClient(base_url=BASE, trust_env=False, follow_redirects=False) as http:
        if not check("匿名 GET /auth/me", (await http.get(ME)).status_code, 401):
            return False
        if args.anonymous_only:
            return True
        if not sys.stdin.isatty():
            print("请在交互式终端运行完整验收")
            return False
        username = input("开发超级管理员用户名 > ").strip()
        if not username or username.casefold() in {"alice","bob","test_alice","test_bob"}:
            print("请使用独立的开发超级管理员账户")
            return False
        admin = await Client.login(http, username, getpass("管理员密码（隐藏输入） > "))
        try:
            passed = await exercise(http, admin, args.protocol)
        finally:
            logout = await admin.request("POST", "/auth/logout")
            closed = check("退出本次管理员会话", logout.status_code, 200)
        return passed and closed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--protocol", type=int, choices=(3, 4), default=4)
    parser.add_argument("--anonymous-only", action="store_true", help="仅检查匿名访问")
    try:
        success = asyncio.run(main(parser.parse_args()))
    except (Exception, KeyboardInterrupt) as exc:
        print(f"FAIL  验收中断（{type(exc).__name__}），请检查开发服务和清理状态")
        success = False
    sys.exit(0 if success else 1)

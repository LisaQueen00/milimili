import asyncio
import hashlib
import os
import secrets
import stat
from base64 import b64encode
from pathlib import Path

from sqlalchemy import select

from app.core.config import CHAT_KEY_FILE, BACKEND_DIR
from app.db.session import AsyncSessionLocal
from app.models.messaging import Acceptance, KeyState


def read_secret(create: bool) -> bytes:
    path = Path(CHAT_KEY_FILE)
    if path.resolve().is_relative_to(BACKEND_DIR.parent):
        raise RuntimeError("Store the chat key outside the source tree")
    if not path.is_absolute() or path.parent.stat().st_mode & 0o077:
        raise RuntimeError("Configure absolute CHAT_KEY_FILE under a private directory")
    if create and not path.exists():
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
            f.write(secrets.token_bytes(32))
            f.flush()
            os.fsync(f.fileno())
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        mode = os.fstat(f.fileno()).st_mode
        if not stat.S_ISREG(mode) or mode & 0o077:
            raise RuntimeError("Invalid chat key file or permissions")
        key = f.read(33)
        if len(key) != 32:
            raise RuntimeError("Check mailbox secret permissions or restore backup")
        return key


async def load_key(initialize: bool = False) -> tuple[str, str]:
    async with AsyncSessionLocal.begin() as db:
        state = await db.get(KeyState, 1)
        if not state and (not initialize or await db.scalar(select(Acceptance.id).limit(1))):
            raise RuntimeError("Initialize chat key or restore deployment state")
        key = await asyncio.to_thread(read_secret, not state)
        key_id = hashlib.sha256(key).hexdigest()
        if not state:
            db.add(KeyState(id=1, key_id=key_id))
        elif state.key_id != key_id:
            raise RuntimeError("Wrong chat key. Restore original backup")
        return key_id, b64encode(key).decode()

import hashlib
import re
import secrets
from datetime import timedelta

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from fastapi import HTTPException, Request
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.session import ClientChallenge, Session
from app.models.user import User
from app.services.session_service import get_session_by_token

TTL = 60


def challenge_error():
    return HTTPException(401, "client_proof_invalid")


def message(nonce: str, token_hash: bytes, method: str, target: str, span: str, body: bytes):
    return "\n".join(("milimili-client-v1", nonce, token_hash.hex(), method, target,
                      span, hashlib.sha256(body).hexdigest())).encode("ascii")


async def issue(db: AsyncSession, token: str | None):
    session = await get_session_by_token(db, token) if token else None
    if not session:
        raise HTTPException(401, "Not authenticated")
    if not session.client_key:
        raise HTTPException(401, "client_upgrade_required")
    user = await db.get(User, session.user_id)
    if not user or user.status != "active":
        raise HTTPException(401, "Not authenticated")
    await db.execute(delete(ClientChallenge).where(
        ClientChallenge.expires_at <= func.now()).execution_options(synchronize_session=False))
    await db.scalar(select(Session.id).where(Session.id == session.id).with_for_update())
    count = await db.scalar(select(func.count()).select_from(ClientChallenge).where(
        ClientChallenge.session_id == session.id))
    if count >= 128:
        raise HTTPException(429, "challenge_limit", headers={"Retry-After": "60"})
    nonce = secrets.token_bytes(32)
    db.add(ClientChallenge(nonce=nonce, session_id=session.id, expires_at=func.now()+timedelta(seconds=TTL)))
    await db.commit()
    return {"challenge": nonce.hex(), "expires_in": TTL}


async def consume(db: AsyncSession, token: str, proof: object, *, request: Request | None = None,
                  protocol: int = 0) -> Session:
    session = await get_session_by_token(db, token)
    if not session:
        raise HTTPException(401, "Not authenticated")
    if not session.client_key or not proof:
        raise HTTPException(401, "client_upgrade_required")
    if not isinstance(proof, str) or not re.fullmatch(r"[0-9a-f]{64}\.[0-9a-f]{128}", proof):
        raise challenge_error()
    nonce, signature = proof.split(".")
    if request is None:
        method, target, span, body = "SOCKET", str(protocol), "", b""
    else:
        method = request.method
        target = request.scope["raw_path"].decode("ascii")
        if request.scope["query_string"]:
            target += "?" + request.scope["query_string"].decode("ascii")
        span = request.headers.get("range", "")
        if not span.isascii() or len(request.headers.getlist("range")) > 1:
            raise challenge_error()
        # Buffered resource chunks already have a bounded size. Preserve the body for handlers.
        if not hasattr(request, "_body"):
            data = bytearray()
            async for chunk in request.stream():
                if len(data)+len(chunk) > (16 << 20)+28:
                    raise HTTPException(413, "Request too large")
                data.extend(chunk)
            request._body = bytes(data)
        body = await request.body()
    try:
        Ed25519PublicKey.from_public_bytes(session.client_key).verify(
            bytes.fromhex(signature), message(nonce, session.token_hash, method, target, span, body))
    except (InvalidSignature, ValueError):
        raise challenge_error() from None
    used = await db.scalar(delete(ClientChallenge).where(
        ClientChallenge.nonce == bytes.fromhex(nonce), ClientChallenge.session_id == session.id,
        ClientChallenge.expires_at > func.clock_timestamp(),
    ).returning(ClientChallenge.session_id).execution_options(synchronize_session=False))
    if not used:
        raise challenge_error()
    await db.commit()
    db.expire_all()
    current = await get_session_by_token(db, token)
    if current is None or current.id != used:
        raise HTTPException(401, "Not authenticated")
    return current

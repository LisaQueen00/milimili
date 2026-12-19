import re
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import config
from app.core.dependencies import get_authenticated_session
from app.db.session import get_db
from app.messaging.mailbox.cleanup import valid_route
from app.messaging.service import authenticated, Rejected
from app.models import FileDelivery, Resource, Session, Target
from app.resources import avatars, storage
from app.resources.lifecycle import now
from app.routers.messaging import reader

router = APIRouter(prefix="/resources", dependencies=[Depends(reader)])
DB = Annotated[AsyncSession, Depends(get_db)]
Identity = Annotated[Session, Depends(get_authenticated_session)]


class Upload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    purpose: Literal["attachment"]
    size: int = Field(gt=0, le=config.RESOURCE_MAX_BYTES)
    length: int = Field(gt=0, le=2**63-1)


def progress(row: Resource):
    return dict(id=row.id, state=row.state, size=row.size, length=row.length,
                chunk_size=row.chunk_size, confirmed=row.confirmed, expires_at=row.expires_at)


async def writer(db: DB, identity: Identity):
    try:
        return await authenticated(db, identity.id, "chat:send")
    except Rejected:
        raise HTTPException(403, "Access denied") from None


@router.post("/uploads", status_code=201)
async def create(data: Upload, db: DB, identity: Identity):
    session = await writer(db, identity)
    chunk = config.RESOURCE_CHUNK_BYTES
    count = (data.size + chunk - 1) // chunk
    if data.length != data.size + count * 28 or count >= 2**32:
        raise HTTPException(422, "Invalid ciphertext length")
    await db.execute(select(func.pg_advisory_xact_lock(66401)))
    owner = Resource.owner_id == session.user_id
    total, reserved, personal, tasks = (await db.execute(select(
        func.sum(Resource.length),
        func.sum(Resource.length - Resource.confirmed),
        func.sum(Resource.length).filter(owner, Resource.message_id.is_(None)),
        func.count().filter(owner, Resource.state == "uploading"),
    ).where(Resource.state != "deleted"))).one()
    if tasks >= config.RESOURCE_UPLOADS or (personal or 0) + data.length > config.RESOURCE_USER_BYTES:
        raise HTTPException(429, "Upload quota")
    free = await run_in_threadpool(storage.available)
    if ((total or 0) + data.length > config.RESOURCE_TOTAL_BYTES or
            free - (reserved or 0) - data.length < config.RESOURCE_FREE_BYTES):
        raise HTTPException(507, "Storage quota")
    stamp = now()
    row = Resource(owner_id=session.user_id, purpose=data.purpose, state="uploading",
                   size=data.size, length=data.length, chunk_size=chunk, created_at=stamp,
                   expires_at=stamp + timedelta(hours=config.RESOURCE_IDLE_HOURS))
    db.add(row)
    await db.commit()
    return progress(row)


async def owned(db: DB, identity: Identity, rid: UUID):
    session = await writer(db, identity)
    row = await db.get(Resource, rid, with_for_update=True)
    if not row or row.owner_id != session.user_id:
        raise HTTPException(404)
    if row.state in ("deleting", "deleted") or row.expires_at <= now():
        raise HTTPException(410)
    if row.state == "active":
        raise HTTPException(409)
    return row


@router.get("/{rid}/upload")
async def status(rid: UUID, db: DB, identity: Identity):
    return progress(await owned(db, identity, rid))


@router.put("/{rid}/chunks/{index}")
async def upload(rid: UUID, index: int, request: Request, db: DB, identity: Identity):
    # No DB locks while a slow request body is arriving.
    size = await db.scalar(select(Resource.chunk_size).where(
        Resource.id == rid, Resource.owner_id == identity.user_id))
    if not size:
        raise HTTPException(404)
    await db.commit()
    buf = bytearray()
    async for part in request.stream():
        if len(buf) + len(part) > size + 28:
            raise HTTPException(413)
        buf.extend(part)
    row = await owned(db, identity, rid)
    offset = index * (size + 28)
    if index < 0 or offset >= row.length or offset > row.confirmed or row.state != "uploading":
        raise HTTPException(409)
    if len(buf) != min(size + 28, row.length - offset):
        raise HTTPException(422)
    if offset == row.confirmed and await run_in_threadpool(storage.available) < config.RESOURCE_FREE_BYTES + len(buf):
        raise HTTPException(507, "Insufficient disk space")
    if not await run_in_threadpool(storage.write, row, offset, bytes(buf)):
        raise HTTPException(409, "Chunk conflict")
    if offset == row.confirmed:
        row.confirmed += len(buf)
        row.expires_at = now() + timedelta(hours=config.RESOURCE_IDLE_HOURS)
    await db.commit()
    return progress(row)


@router.post("/{rid}/complete")
async def complete(rid: UUID, db: DB, identity: Identity):
    row = await owned(db, identity, rid)
    if row.confirmed != row.length:
        raise HTTPException(409)
    if row.state == "uploading":
        await run_in_threadpool(storage.promote, row)
        row.state = "ready"
        row.expires_at = now() + timedelta(hours=config.RESOURCE_READY_HOURS)
        await db.commit()
    return progress(row)


@router.delete("/{rid}/upload")
async def cancel(rid: UUID, db: DB, identity: Identity):
    row = await owned(db, identity, rid)
    row.state = "deleting"
    await db.commit()
    return Response(status_code=204)


async def authorize(db: DB, identity: Identity, rid: UUID, ack=False):
    row = await db.get(Resource, rid, with_for_update=True)
    if not row or not row.message_id:
        raise HTTPException(404)
    pair = (await db.execute(select(Target, FileDelivery)
        .join(FileDelivery, FileDelivery.target_id == Target.id)
        .where(FileDelivery.resource_id == rid, Target.message_id == row.message_id,
               Target.user_id == identity.user_id, Target.device_id == identity.device_id,
               Target.generation == identity.device_generation))).one_or_none()
    if not pair or not await valid_route(db, pair[0]):
        raise HTTPException(404)
    target, grant = pair
    if ack and grant.confirmed_at:
        return row, grant
    if row.state != "active" or row.expires_at <= now():
        raise HTTPException(410)
    if target.state not in ("pending", "queued", "offered", "done", "planned"):
        raise HTTPException(403)
    return row, grant


@router.post("/{rid}/ack")
async def acknowledge(rid: UUID, db: DB, identity: Identity):
    _, grant = await authorize(db, identity, rid, True)
    if not grant.confirmed_at:
        grant.confirmed_at = now()
        await db.commit()
    return Response(status_code=204)


def interval(value: str, length: int):
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", value)
    if match:
        first, last = match.groups()
        start = int(first) if first else max(0, length - int(last or 0))
        end = min(length - 1, int(last)) if first and last else length - 1
        if start <= end:
            return start, end
    raise HTTPException(416, headers={"Content-Range": f"bytes */{length}"})


class Download(StreamingResponse):
    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.file.close()


@router.get("/{rid}/content")
async def content(rid: UUID, request: Request, db: DB, identity: Identity):
    row, _ = await authorize(db, identity, rid)
    ranges = request.headers.getlist("range")
    start, end = interval(",".join(ranges), row.length) if ranges else (0, row.length - 1)
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(end-start+1),
               "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    if ranges:
        headers["Content-Range"] = f"bytes {start}-{end}/{row.length}"
    obj = await run_in_threadpool(storage.download, row)
    try:
        await db.commit()

        def blocks():
            obj.seek(start)
            remaining = end - start + 1
            while remaining:
                part = obj.read(min(65536, remaining))
                if not part:
                    raise OSError("Short object")
                remaining -= len(part)
                yield part

        response = Download(blocks(), status_code=206 if ranges else 200,
                            media_type="application/octet-stream", headers=headers)
        response.file = obj
        return response
    except BaseException:
        obj.close()
        raise


@router.put("/avatars/me", status_code=204)
async def put_avatar(request: Request, identity: Identity):
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "Expected RGBA pixels")
    pixels = bytearray()
    async for part in request.stream():
        if len(pixels) + len(part) > avatars.LENGTH:
            raise HTTPException(413, "Avatar too large")
        pixels.extend(part)
    if len(pixels) != avatars.LENGTH:
        raise HTTPException(422, "Invalid avatar size")
    await run_in_threadpool(avatars.replace, identity.user_id, bytes(pixels))


@router.delete("/avatars/me", status_code=204)
async def delete_avatar(identity: Identity):
    await run_in_threadpool(avatars.replace, identity.user_id, None)


@router.get("/avatars/{user_id}")
async def get_avatar(user_id: UUID, request: Request, identity: Identity):
    data = await run_in_threadpool(avatars.read, user_id)
    if data is None:
        return Response(status_code=204)
    headers = {"ETag": avatars.version(data), "Cache-Control": "private, no-cache",
               "X-Content-Type-Options": "nosniff"}
    if request.headers.get("if-none-match") == headers["ETag"]:
        return Response(status_code=304, headers=headers)
    return Response(data, media_type="image/png", headers=headers)

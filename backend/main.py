from fastapi import FastAPI
from app.core.origin import OriginGuardMiddleware
from app.routers.auth import router as auth_router
from app.routers.users import router as users_router
from app.routers.conversations import router as conversations_router
from fastapi.middleware.cors import CORSMiddleware

import socketio
from app.realtime.server import sio
from app.realtime.consumer import connections
from app.db.session import engine

from app.core.config import ALLOWED_ORIGINS

import asyncio
from contextlib import asynccontextmanager, suppress

from app.messaging.runtime import cleanup_loop
from app.routers.messaging import router as messaging_router
from app.realtime import server
from app.services.chat_key_service import load_key
from app.core.config import NATS_TOKEN
from app.core import config


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not NATS_TOKEN:
        raise RuntimeError("Configure NATS_TOKEN")
    server.key_id = (await load_key())[0]
    resources = None
    if config.RESOURCE_ROOT:
        storage.check_root()
        resources = asyncio.create_task(resource_cleanup())
    try:
        cleanup_task = asyncio.create_task(cleanup_loop())
        try:
            yield
        finally:
            cleanup_task.cancel()
            with suppress(asyncio.CancelledError):
                await cleanup_task
    finally:
        if resources:
            resources.cancel()
            with suppress(asyncio.CancelledError):
                await resources
        server.key_id = None
        connections.inflight.clear()
        connections.online.clear()
        connections.wake = asyncio.Event()
        try:
            await sio.shutdown()
        finally:
            await engine.dispose()


app = FastAPI(lifespan=lifespan)

app.add_middleware(OriginGuardMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)
app.include_router(auth_router)
app.include_router(messaging_router)
app.include_router(users_router)
app.include_router(conversations_router)
if config.RESOURCE_ROOT:
    from app.resources import storage
    from app.resources.lifecycle import cleanup_loop as resource_cleanup
    from app.routers.resources import router as resources_router

    app.include_router(resources_router)


@app.get("/")
async def root():
    return {"message": "Hello from milimili!"}

socket_app = socketio.ASGIApp(
    sio,
    other_asgi_app=app,
)

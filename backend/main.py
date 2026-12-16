from fastapi import FastAPI
from app.core.origin import OriginGuardMiddleware
from app.routers.auth import router as auth_router
from app.routers.users import router as users_router
from app.routers.conversations import router as conversations_router
from fastapi.middleware.cors import CORSMiddleware

import socketio
from app.realtime.server import sio

from app.core.config import ALLOWED_ORIGINS

import asyncio
from contextlib import asynccontextmanager, suppress

from app.messaging.runtime import cleanup_loop


@asynccontextmanager
async def lifespan(app: FastAPI):
    cleanup_task = asyncio.create_task(
        cleanup_loop()
    )

    try:
        yield

    finally:
        cleanup_task.cancel()

        with suppress(asyncio.CancelledError):
            await cleanup_task


app = FastAPI(lifespan=lifespan)

app.add_middleware(OriginGuardMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)
app.include_router(auth_router)
app.include_router(users_router)
app.include_router(conversations_router)


@app.get("/")
async def root():
    return {"message": "Hello from milimili!"}

socket_app = socketio.ASGIApp(
    sio,
    other_asgi_app=app,
)
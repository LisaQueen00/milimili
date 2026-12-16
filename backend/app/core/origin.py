from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.config import ALLOWED_ORIGINS


SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


class OriginGuardMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope["method"].upper()

        if method in SAFE_METHODS:
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        origin = headers.get("origin")
        authorization = headers.get("authorization")

        if origin in ALLOWED_ORIGINS:
            await self.app(scope, receive, send)
            return

        if origin is None:
            if (
                scope["path"] == "/auth/login"
                or authorization is not None
            ):
                await self.app(scope, receive, send)
                return

        response = JSONResponse(
            {"detail": "Origin not allowed"},
            status_code=403,
        )

        await response(scope, receive, send)
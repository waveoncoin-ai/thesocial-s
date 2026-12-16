import re

from fastapi import HTTPException
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .dish_photos import MAX_PHOTO_BASE64

JSON_LIMIT = 128 * 1024
PHOTO_REQUEST_LIMIT = MAX_PHOTO_BASE64 + JSON_LIMIT
PHOTO_ROUTES = re.compile(
    r"/api/v1/admin/(?:shops(?:/[^/]+(?:/products|/profile)?)?|products/[^/]+|cravings(?:/[^/]+)?)"
)


class RequestBodyLimit:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] not in {"POST", "PUT", "PATCH", "DELETE"}:
            await self.app(scope, receive, send)
            return

        limit = PHOTO_REQUEST_LIMIT if PHOTO_ROUTES.fullmatch(scope["path"]) else JSON_LIMIT
        length = Headers(scope=scope).get("content-length")
        if length is not None:
            if not length.isascii() or not length.isdecimal():
                await JSONResponse({"detail": "Invalid request length."}, status_code=400)(scope, receive, send)
                return
            if len(length) > 19 or int(length) > limit:
                await JSONResponse({"detail": "Request body is too large."}, status_code=413)(scope, receive, send)
                return

        size = 0

        async def limited_receive() -> Message:
            nonlocal size
            message = await receive()
            if message["type"] == "http.request":
                size += len(message.get("body", b""))
                if size > limit:
                    raise HTTPException(413, "Request body is too large.")
            return message

        await self.app(scope, limited_receive, send)

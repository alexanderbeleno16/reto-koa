from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .settings import VerificationSettings

REQUEST_TOO_LARGE = {
    "detail": {
        "code": "request_too_large",
        "message": "La solicitud excede el tamaño máximo permitido.",
        "retryable": False,
    }
}


class RequestBodyTooLargeError(Exception):
    pass


class RequestBodyLimitMiddleware:
    """Bound the verification body before Starlette parses multipart data."""

    def __init__(self, app: ASGIApp, *, settings: VerificationSettings) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] != "POST"
            or scope["path"] != "/api/v1/verifications"
        ):
            await self.app(scope, receive, send)
            return

        content_length = _content_length(scope)
        if (
            content_length is not None
            and content_length > self.settings.max_request_bytes
        ):
            await self._reject(scope, receive, send)
            return

        received = 0
        response_started = False

        async def bounded_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.settings.max_request_bytes:
                    raise RequestBodyTooLargeError
            return message

        async def tracked_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, bounded_receive, tracked_send)
        except RequestBodyTooLargeError:
            if response_started:
                raise
            await self._reject(scope, receive, send)

    @staticmethod
    async def _reject(scope: Scope, receive: Receive, send: Send) -> None:
        response = JSONResponse(REQUEST_TOO_LARGE, status_code=413)
        await response(scope, receive, send)

def _content_length(scope: Scope) -> int | None:
    for name, value in scope["headers"]:
        if name.lower() != b"content-length":
            continue
        try:
            parsed = int(value)
        except ValueError:
            return None
        return parsed if parsed >= 0 else None
    return None

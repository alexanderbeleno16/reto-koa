import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from starlette import formparsers
from starlette.types import ASGIApp, Message, Scope

from app.main import create_app
from app.verification.models import (
    DocumentType,
    RawImage,
    VerificationOutcome,
    VerificationResponse,
)
from app.verification.router import get_verification_service
from app.verification.settings import VerificationSettings


class StubService:
    def __init__(self) -> None:
        self.called = False

    async def verify(
        self, _selfie: RawImage, _document: RawImage, document_type: DocumentType
    ) -> VerificationResponse:
        self.called = True
        return VerificationResponse(
            outcome=VerificationOutcome.MATCH,
            similarity=0.5,
            threshold=0.5,
            document_type=document_type,
        )


async def invoke(
    app: ASGIApp,
    *,
    headers: list[tuple[bytes, bytes]],
    chunks: list[bytes],
) -> tuple[int, dict[str, Any]]:
    incoming: AsyncIterator[Message] = _messages(chunks)
    sent: list[Message] = []
    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/v1/verifications",
        "raw_path": b"/api/v1/verifications",
        "query_string": b"",
        "root_path": "",
        "headers": headers,
        "client": ("127.0.0.1", 1),
        "server": ("test", 80),
    }

    async def receive() -> Message:
        return await anext(incoming)

    async def send(message: Message) -> None:
        sent.append(message)

    await app(scope, receive, send)
    start = next(message for message in sent if message["type"] == "http.response.start")
    body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return start["status"], json.loads(body)


async def _messages(chunks: list[bytes]) -> AsyncIterator[Message]:
    for index, chunk in enumerate(chunks):
        yield {
            "type": "http.request",
            "body": chunk,
            "more_body": index < len(chunks) - 1,
        }


def _app(service: StubService) -> ASGIApp:
    settings = VerificationSettings(
        VERIFICATION_MAX_FILE_BYTES=100,
        VERIFICATION_MAX_REQUEST_BYTES=300,
    )
    app = create_app(settings)
    app.dependency_overrides[get_verification_service] = lambda: service
    return app


async def test_rejects_declared_oversize_before_real_route_handler() -> None:
    service = StubService()

    status, payload = await invoke(
        _app(service),
        headers=[(b"content-length", b"301")],
        chunks=[b""],
    )

    assert status == 413
    assert payload == {
        "detail": {
            "code": "request_too_large",
            "message": "La solicitud excede el tamaño máximo permitido.",
            "retryable": False,
        }
    }
    assert service.called is False


async def test_chunked_overflow_closes_real_multipart_files_without_spooling_to_disk(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_spool_max_size = formparsers.MultiPartParser.spool_max_size
    boundary = b"boundary"
    first_chunk = (
        b"--"
        + boundary
        + b'\r\nContent-Disposition: form-data; name="selfie"; filename="selfie.jpg"\r\n'
        + b"Content-Type: image/jpeg\r\n\r\n"
        + (b"a" * 120)
    )
    assert len(first_chunk) <= 300
    second_chunk = b"b" * (301 - len(first_chunk))
    created_files: list[Any] = []
    real_spooled_file = formparsers.SpooledTemporaryFile

    def record_spooled_file(*args: Any, **kwargs: Any) -> Any:
        file = real_spooled_file(*args, **kwargs)
        created_files.append(file)
        return file

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", record_spooled_file)
    service = StubService()

    status, payload = await invoke(
        _app(service),
        headers=[
            (b"transfer-encoding", b"chunked"),
            (b"content-type", b"multipart/form-data; boundary=boundary"),
        ],
        chunks=[first_chunk, second_chunk],
    )

    assert status == 413
    assert payload["detail"]["code"] == "request_too_large"
    assert service.called is False
    assert len(created_files) == 1
    assert created_files[0].closed is True
    assert getattr(created_files[0], "_rolled", None) is False
    assert created_files[0].name is None
    assert formparsers.MultiPartParser.spool_max_size == original_spool_max_size

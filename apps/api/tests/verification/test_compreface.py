import json
from collections.abc import AsyncIterator

import httpx
import pytest

from app.verification.compreface import HttpxCompreFaceAdapter
from app.verification.models import (
    DependencyUnavailableError,
    InvalidDependencyResponseError,
    InvalidImageError,
    ValidatedImage,
)
from app.verification.settings import VerificationSettings

SELFIE = ValidatedImage(b"selfie-bytes", "image/jpeg", 100, 100)
DOCUMENT = ValidatedImage(b"document-bytes", "image/png", 100, 100)


class SlowByteStream(httpx.AsyncByteStream):
    def __init__(self, chunks: list[bytes], *, delay_seconds: float = 0) -> None:
        self.chunks = chunks
        self.delay_seconds = delay_seconds
        self.yielded_chunks = 0
        self.closed = False

    async def __aiter__(self) -> AsyncIterator[bytes]:
        import asyncio

        for chunk in self.chunks:
            if self.delay_seconds:
                await asyncio.sleep(self.delay_seconds)
            self.yielded_chunks += 1
            yield chunk

    async def aclose(self) -> None:
        self.closed = True


def settings(**overrides: object) -> VerificationSettings:
    return VerificationSettings(
        COMPREFACE_BASE_URL="http://compreface-api:8080",
        COMPREFACE_API_KEY="secret",
        **overrides,
    )


async def test_sends_exact_contract_and_parses_success() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        assert request.url == "http://compreface-api:8080/api/v1/verification/verify?limit=0"
        assert request.headers["x-api-key"] == "secret"
        assert request.headers["accept-encoding"] == "identity"
        body = request.content
        assert b'name="source_image"' in body
        assert b'name="target_image"' in body
        assert b"face_plugins" not in body
        return httpx.Response(
            200,
            stream=SlowByteStream(
                [
                    json.dumps(
                        {
                            "result": [
                                {
                                    "source_image_face": {},
                                    "face_matches": [{"similarity": 0.75}],
                                }
                            ]
                        }
                    ).encode()
                ]
            ),
        )

    result = await HttpxCompreFaceAdapter(
        settings(), transport=httpx.MockTransport(handler)
    ).verify(SELFIE, DOCUMENT)
    assert result.source_face_count == 1
    assert result.target_face_count == 1
    assert result.similarity == 0.75
    assert calls == 1


@pytest.mark.parametrize(
    ("media_type", "extension"),
    [
        ("image/jpeg", "jpg"),
        ("image/png", "png"),
        ("image/webp", "webp"),
    ],
)
async def test_sends_safe_filenames_with_extensions_derived_from_media_type(
    media_type: str,
    extension: str,
) -> None:
    selfie = ValidatedImage(b"selfie-bytes", media_type, 100, 100)
    document = ValidatedImage(b"document-bytes", media_type, 100, 100)

    def handler(request: httpx.Request) -> httpx.Response:
        body = request.content
        assert (
            f'name="source_image"; filename="selfie.{extension}"'.encode() in body
        )
        assert (
            f'name="target_image"; filename="document.{extension}"'.encode() in body
        )
        assert body.count(f"Content-Type: {media_type}".encode()) == 2
        return httpx.Response(
            200,
            stream=SlowByteStream(
                [
                    json.dumps(
                        {
                            "result": [
                                {
                                    "source_image_face": {},
                                    "face_matches": [{"similarity": 0.75}],
                                }
                            ]
                        }
                    ).encode()
                ]
            ),
        )

    await HttpxCompreFaceAdapter(
        settings(), transport=httpx.MockTransport(handler)
    ).verify(selfie, document)


async def test_rejects_unsupported_validated_media_type_before_transport() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(500)

    unsupported_selfie = ValidatedImage(b"selfie-bytes", "image/gif", 100, 100)
    adapter = HttpxCompreFaceAdapter(
        settings(), transport=httpx.MockTransport(handler)
    )

    with pytest.raises(InvalidDependencyResponseError) as captured:
        await adapter.verify(unsupported_selfie, DOCUMENT)

    assert captured.value.code == "unsupported_validated_image_type"
    assert calls == 0


@pytest.mark.parametrize("status", [401, 429, 500, 503])
async def test_maps_unavailable_statuses_without_retry(status: int) -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(status)

    with pytest.raises(DependencyUnavailableError):
        await HttpxCompreFaceAdapter(
            settings(), transport=httpx.MockTransport(handler)
        ).verify(SELFIE, DOCUMENT)
    assert calls == 1


async def test_maps_exact_vendor_no_face_code_without_exposing_vendor_message() -> None:
    vendor_message = "SENSITIVE_VENDOR_DIAGNOSTIC"
    transport = httpx.MockTransport(
        lambda _request: httpx.Response(
            400,
            headers={"content-type": "application/json"},
            stream=SlowByteStream(
                [json.dumps({"code": 28, "message": vendor_message}).encode()]
            ),
        )
    )

    with pytest.raises(InvalidImageError) as captured:
        await HttpxCompreFaceAdapter(settings(), transport=transport).verify(
            SELFIE, DOCUMENT
        )

    assert captured.value.code == "face_not_detected"
    assert captured.value.message == (
        "No se detectó un rostro utilizable en una o ambas imágenes. "
        "Reinicia la verificación y vuelve a capturarlas."
    )
    assert captured.value.retryable is False
    assert vendor_message not in str(captured.value)
    assert vendor_message not in captured.value.message


@pytest.mark.parametrize(
    "payload",
    [
        json.dumps({"code": True, "message": "SENSITIVE_VENDOR_DIAGNOSTIC"}).encode(),
        json.dumps({"code": "28", "message": "SENSITIVE_VENDOR_DIAGNOSTIC"}).encode(),
        json.dumps(
            {
                "error": {"code": 28},
                "message": "SENSITIVE_VENDOR_DIAGNOSTIC",
            }
        ).encode(),
        json.dumps({"code": 29, "message": "SENSITIVE_VENDOR_DIAGNOSTIC"}).encode(),
        b'{"code":',
    ],
)
async def test_keeps_unknown_or_malformed_vendor_bad_request_generic(
    payload: bytes,
) -> None:
    vendor_message = "SENSITIVE_VENDOR_DIAGNOSTIC"
    transport = httpx.MockTransport(
        lambda _request: httpx.Response(
            400,
            headers={"content-type": "application/json"},
            stream=SlowByteStream([payload]),
        )
    )

    with pytest.raises(InvalidDependencyResponseError) as captured:
        await HttpxCompreFaceAdapter(settings(), transport=transport).verify(
            SELFIE, DOCUMENT
        )

    assert captured.value.code == "invalid_compreface_response"
    assert captured.value.retryable is False
    assert vendor_message not in str(captured.value)
    assert vendor_message not in captured.value.message


@pytest.mark.parametrize(
    "payload",
    [
        b"not-json",
        json.dumps({}).encode(),
        json.dumps({"result": [{"source_image_face": {}, "face_matches": [{}]}]}).encode(),
    ],
)
async def test_rejects_malformed_payload(payload: bytes) -> None:
    transport = httpx.MockTransport(
        lambda _request: httpx.Response(200, stream=SlowByteStream([payload]))
    )
    with pytest.raises(InvalidDependencyResponseError):
        await HttpxCompreFaceAdapter(settings(), transport=transport).verify(
            SELFIE, DOCUMENT
        )


async def test_maps_timeout_connect_and_unconfigured() -> None:
    for error in (
        httpx.ConnectError("offline"),
        httpx.ReadTimeout("slow"),
    ):
        transport = httpx.MockTransport(lambda _request, error=error: (_ for _ in ()).throw(error))
        with pytest.raises(DependencyUnavailableError):
            await HttpxCompreFaceAdapter(settings(), transport=transport).verify(
                SELFIE, DOCUMENT
            )

    with pytest.raises(DependencyUnavailableError) as captured:
        await HttpxCompreFaceAdapter(VerificationSettings()).verify(SELFIE, DOCUMENT)
    assert captured.value.code == "compreface_unconfigured"


async def test_total_deadline_bounds_a_slow_drip_response_without_retry() -> None:
    calls = 0
    stream = SlowByteStream([b"{", b'"result": []}'], delay_seconds=0.02)

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, stream=stream)

    adapter = HttpxCompreFaceAdapter(
        settings(COMPREFACE_TOTAL_DEADLINE_SECONDS=0.01),
        transport=httpx.MockTransport(handler),
    )

    with pytest.raises(DependencyUnavailableError) as captured:
        await adapter.verify(SELFIE, DOCUMENT)

    assert captured.value.code == "compreface_unavailable"
    assert calls == 1
    assert stream.closed is True


@pytest.mark.parametrize("status", [200, 400])
async def test_rejects_oversized_streaming_response_without_buffering_the_rest(
    status: int,
) -> None:
    stream = SlowByteStream([b"1234", b"5", b"unread"])
    adapter = HttpxCompreFaceAdapter(
        settings(COMPREFACE_MAX_RESPONSE_BYTES=4),
        transport=httpx.MockTransport(
            lambda _request: httpx.Response(status, stream=stream)
        ),
    )

    with pytest.raises(InvalidDependencyResponseError) as captured:
        await adapter.verify(SELFIE, DOCUMENT)

    assert captured.value.code == "compreface_response_too_large"
    assert stream.yielded_chunks == 2
    assert stream.closed is True


@pytest.mark.parametrize("content_encoding", ["gzip", "deflate", "br", "gzip, br"])
@pytest.mark.parametrize("status", [200, 400])
async def test_rejects_encoded_responses_before_reading_or_decoding(
    content_encoding: str,
    status: int,
) -> None:
    stream = SlowByteStream([b"not-a-valid-encoded-payload"])
    adapter = HttpxCompreFaceAdapter(
        settings(),
        transport=httpx.MockTransport(
            lambda _request: httpx.Response(
                status,
                headers={"content-encoding": content_encoding},
                stream=stream,
            )
        ),
    )

    with pytest.raises(InvalidDependencyResponseError) as captured:
        await adapter.verify(SELFIE, DOCUMENT)

    assert captured.value.code == "unsupported_compreface_content_encoding"
    assert stream.yielded_chunks == 0
    assert stream.closed is True


async def test_identity_encoded_raw_response_still_uses_the_raw_byte_cap() -> None:
    stream = SlowByteStream([b"1234", b"5", b"unread"])
    adapter = HttpxCompreFaceAdapter(
        settings(COMPREFACE_MAX_RESPONSE_BYTES=4),
        transport=httpx.MockTransport(
            lambda _request: httpx.Response(
                200,
                headers={"content-encoding": "identity"},
                stream=stream,
            )
        ),
    )

    with pytest.raises(InvalidDependencyResponseError) as captured:
        await adapter.verify(SELFIE, DOCUMENT)

    assert captured.value.code == "compreface_response_too_large"
    assert stream.yielded_chunks == 2
    assert stream.closed is True

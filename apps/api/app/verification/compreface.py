import asyncio
import json
import math
from collections.abc import Mapping
from typing import Any, Never

import httpx

from .models import (
    DependencyUnavailableError,
    FaceComparison,
    InvalidDependencyResponseError,
    InvalidImageError,
    ValidatedImage,
)
from .settings import VerificationSettings

_MEDIA_TYPE_EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}


class HttpxCompreFaceAdapter:
    def __init__(
        self,
        settings: VerificationSettings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self.transport = transport

    async def verify(
        self, selfie: ValidatedImage, document: ValidatedImage
    ) -> FaceComparison:
        secret = self.settings.compreface_api_key
        if secret is None or not secret.get_secret_value():
            raise DependencyUnavailableError(
                "compreface_unconfigured",
                "El servicio de verificación no está configurado.",
            )
        timeout = httpx.Timeout(
            connect=self.settings.connect_timeout_seconds,
            read=self.settings.read_timeout_seconds,
            write=self.settings.write_timeout_seconds,
            pool=self.settings.pool_timeout_seconds,
        )
        params: dict[str, str] = {"limit": "0"}
        if self.settings.detector_probability_threshold is not None:
            params["det_prob_threshold"] = str(
                self.settings.detector_probability_threshold
            )
        try:
            async with asyncio.timeout(self.settings.total_deadline_seconds):
                async with httpx.AsyncClient(
                    base_url=self.settings.compreface_base_url.rstrip("/"),
                    timeout=timeout,
                    transport=self.transport,
                ) as client:
                    async with client.stream(
                        "POST",
                        "/api/v1/verification/verify",
                        params=params,
                        headers={
                            "x-api-key": secret.get_secret_value(),
                            "accept-encoding": "identity",
                        },
                        files={
                            "source_image": (
                                _safe_filename("selfie", selfie.media_type),
                                selfie.content,
                                selfie.media_type,
                            ),
                            "target_image": (
                                _safe_filename("document", document.media_type),
                                document.content,
                                document.media_type,
                            ),
                        },
                    ) as response:
                        if response.status_code == 400:
                            _validate_content_encoding(response)
                            response_content = await _read_bounded_response(
                                response, self.settings.max_response_bytes
                            )
                            _raise_for_bad_request(response_content)
                        _raise_for_status(response)
                        _validate_content_encoding(response)
                        response_content = await _read_bounded_response(
                            response, self.settings.max_response_bytes
                        )
        except (TimeoutError, httpx.TransportError):
            raise DependencyUnavailableError(
                "compreface_unavailable",
                "El servicio de verificación no está disponible.",
                retryable=True,
            ) from None

        try:
            payload = json.loads(response_content)
        except (UnicodeDecodeError, ValueError):
            raise _invalid_response() from None
        return _parse_response(payload)


def _safe_filename(stem: str, media_type: str) -> str:
    try:
        extension = _MEDIA_TYPE_EXTENSIONS[media_type]
    except KeyError:
        raise InvalidDependencyResponseError(
            "unsupported_validated_image_type",
            "El formato de imagen validado no es compatible con el servicio de verificación.",
        ) from None
    return f"{stem}.{extension}"


def _raise_for_bad_request(response_content: bytes) -> Never:
    try:
        payload = json.loads(response_content)
    except (UnicodeDecodeError, ValueError):
        raise _invalid_status_response() from None
    if not isinstance(payload, Mapping):
        raise _invalid_status_response()
    code = payload.get("code")
    if isinstance(code, bool) or not isinstance(code, int) or code != 28:
        raise _invalid_status_response()
    raise InvalidImageError(
        "face_not_detected",
        "No se detectó un rostro utilizable en una o ambas imágenes. "
        "Reinicia la verificación y vuelve a capturarlas.",
    )


def _raise_for_status(response: httpx.Response) -> None:
    if response.status_code in {401, 403}:
        raise DependencyUnavailableError(
            "compreface_auth_failed",
            "El servicio de verificación no está configurado correctamente.",
        )
    if response.status_code == 429 or response.status_code >= 500:
        raise DependencyUnavailableError(
            "compreface_unavailable",
            "El servicio de verificación no está disponible.",
            retryable=True,
        )
    if not response.is_success:
        raise _invalid_status_response()


async def _read_bounded_response(response: httpx.Response, max_bytes: int) -> bytes:
    content = bytearray()
    async for chunk in response.aiter_raw():
        if len(chunk) > max_bytes - len(content):
            raise InvalidDependencyResponseError(
                "compreface_response_too_large",
                "El servicio de verificación devolvió una respuesta demasiado grande.",
                retryable=True,
            )
        content.extend(chunk)
    return bytes(content)


def _validate_content_encoding(response: httpx.Response) -> None:
    content_encoding = response.headers.get("content-encoding")
    if content_encoding is None or content_encoding.strip().lower() == "identity":
        return
    raise InvalidDependencyResponseError(
        "unsupported_compreface_content_encoding",
        "El servicio de verificación devolvió una codificación no permitida.",
        retryable=True,
    )


def _parse_response(payload: Any) -> FaceComparison:
    if not isinstance(payload, Mapping):
        raise _invalid_response()
    results = payload.get("result")
    if not isinstance(results, list):
        raise _invalid_response()
    source_count = len(results)
    if source_count != 1:
        return FaceComparison(source_count, 0, None)
    result = results[0]
    if not isinstance(result, Mapping) or not isinstance(
        result.get("source_image_face"), Mapping
    ):
        raise _invalid_response()
    matches = result.get("face_matches")
    if not isinstance(matches, list):
        raise _invalid_response()
    target_count = len(matches)
    if target_count != 1:
        return FaceComparison(1, target_count, None)
    match = matches[0]
    if not isinstance(match, Mapping):
        raise _invalid_response()
    similarity = match.get("similarity")
    if (
        isinstance(similarity, bool)
        or not isinstance(similarity, (int, float))
        or not math.isfinite(float(similarity))
        or not 0 <= float(similarity) <= 1
    ):
        raise _invalid_response()
    return FaceComparison(1, 1, float(similarity))


def _invalid_response() -> InvalidDependencyResponseError:
    return InvalidDependencyResponseError(
        "invalid_compreface_response",
        "El servicio de verificación devolvió una respuesta inválida.",
        retryable=True,
    )


def _invalid_status_response() -> InvalidDependencyResponseError:
    return InvalidDependencyResponseError(
        "invalid_compreface_response",
        "El servicio de verificación devolvió una respuesta inválida.",
    )

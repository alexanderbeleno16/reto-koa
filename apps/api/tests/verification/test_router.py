from dataclasses import dataclass

from fastapi.testclient import TestClient

from app.main import create_app
from app.verification.compreface import HttpxCompreFaceAdapter
from app.verification.image_validator import OpenCvImageValidator
from app.verification.models import (
    DependencyUnavailableError,
    DocumentType,
    InvalidDependencyResponseError,
    InvalidImageError,
    RawImage,
    UnsupportedMediaError,
    VerificationOutcome,
    VerificationResponse,
)
from app.verification.multipart import (
    VerificationMultipartParser,
    get_verification_multipart_parser,
)
from app.verification.request_limit import RequestBodyLimitMiddleware
from app.verification.router import get_verification_service
from app.verification.settings import VerificationSettings, get_settings


@dataclass
class StubService:
    failure: Exception | None = None

    async def verify(
        self, selfie: RawImage, document: RawImage, document_type: DocumentType
    ) -> VerificationResponse:
        if self.failure is not None:
            raise self.failure
        assert selfie.content == b"selfie"
        assert document.content == b"document"
        return VerificationResponse(
            outcome=VerificationOutcome.MATCH,
            similarity=0.5,
            threshold=0.5,
            document_type=document_type,
        )


def client(service: StubService, *, max_bytes: int = 5 * 1024 * 1024) -> TestClient:
    app = create_app(
        VerificationSettings(
            VERIFICATION_MAX_FILE_BYTES=max_bytes,
            VERIFICATION_MAX_REQUEST_BYTES=max_bytes * 2 + 1024,
        )
    )
    app.dependency_overrides[get_verification_service] = lambda: service
    return TestClient(app)


def files() -> dict[str, tuple[str, bytes, str]]:
    return {
        "selfie": ("private-name.jpg", b"selfie", "image/jpeg"),
        "document": ("private-name.png", b"document", "image/png"),
    }


def test_multipart_success_and_real_document_type_value() -> None:
    response = client(StubService()).post(
        "/api/v1/verifications",
        files=files(),
        data={"document_type": "licencia-conduccion"},
    )
    assert response.status_code == 200
    assert response.json() == {
        "outcome": "match",
        "similarity": 0.5,
        "threshold": 0.5,
        "document_type": "licencia-conduccion",
    }


def test_maps_domain_and_request_errors() -> None:
    response = client(
        StubService(InvalidImageError("selfie_no_face", "Falta un rostro."))
    ).post("/api/v1/verifications", files=files(), data={"document_type": "cedula"})
    assert response.status_code == 422
    assert response.json()["detail"] == {
        "code": "selfie_no_face",
        "message": "Falta un rostro.",
        "retryable": False,
    }

    invalid = client(StubService()).post(
        "/api/v1/verifications", files=files(), data={"document_type": "licencia_conduccion"}
    )
    assert invalid.status_code == 400
    assert invalid.json()["detail"]["code"] == "invalid_request"


def test_maps_media_and_dependency_errors() -> None:
    cases = [
        (
            UnsupportedMediaError("invalid_image_signature", "Firma inválida."),
            415,
        ),
        (
            DependencyUnavailableError(
                "compreface_unavailable", "No disponible.", retryable=True
            ),
            503,
        ),
        (
            InvalidDependencyResponseError(
                "invalid_compreface_response", "Respuesta inválida."
            ),
            502,
        ),
    ]
    for error, expected_status in cases:
        response = client(StubService(error)).post(
            "/api/v1/verifications",
            files=files(),
            data={"document_type": "cedula"},
        )
        assert response.status_code == expected_status
        assert response.json()["detail"]["code"] == error.code


def test_enforces_per_file_size() -> None:
    response = client(StubService(), max_bytes=4).post(
        "/api/v1/verifications", files=files(), data={"document_type": "carne"}
    )
    assert response.status_code == 413
    assert response.json()["detail"]["code"] == "image_too_large"
    assert "5 MiB" not in response.json()["detail"]["message"]


def test_normalizes_malformed_multipart() -> None:
    response = client(StubService()).post(
        "/api/v1/verifications",
        content=b"not-a-valid-multipart-body",
        headers={"content-type": "multipart/form-data; boundary=broken"},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == {
        "code": "invalid_request",
        "message": "La solicitud no tiene el formato esperado.",
        "retryable": False,
    }


def test_create_app_binds_one_settings_instance_to_every_boundary() -> None:
    runtime_settings = VerificationSettings()
    app = create_app(runtime_settings)

    provider = app.dependency_overrides[get_settings]
    assert provider() is runtime_settings
    middleware = next(
        item for item in app.user_middleware if item.cls is RequestBodyLimitMiddleware
    )
    assert middleware.kwargs["settings"] is runtime_settings

    parser = get_verification_multipart_parser(runtime_settings)
    assert isinstance(parser, VerificationMultipartParser)
    assert parser.settings is runtime_settings

    service = get_verification_service(runtime_settings)
    assert isinstance(service.validator, OpenCvImageValidator)
    assert service.validator.settings is runtime_settings
    assert isinstance(service.verifier, HttpxCompreFaceAdapter)
    assert service.verifier.settings is runtime_settings

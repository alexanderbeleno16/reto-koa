from dataclasses import dataclass

import pytest

from app.verification.models import (
    DependencyUnavailableError,
    DocumentType,
    FaceComparison,
    ImageRole,
    InvalidImageError,
    RawImage,
    ValidatedImage,
    VerificationOutcome,
)
from app.verification.service import VerificationService


@dataclass
class StubValidator:
    failure_role: ImageRole | None = None

    def validate(self, image: RawImage, role: ImageRole) -> ValidatedImage:
        if role == self.failure_role:
            raise InvalidImageError(f"{role.value}_too_blurry", "Imagen borrosa.")
        return ValidatedImage(image.content, image.media_type, 100, 100)


@dataclass
class StubVerifier:
    comparison: FaceComparison | None = None
    failure: Exception | None = None

    async def verify(
        self, selfie: ValidatedImage, document: ValidatedImage
    ) -> FaceComparison:
        if self.failure is not None:
            raise self.failure
        assert selfie.content == b"selfie"
        assert document.content == b"document"
        assert self.comparison is not None
        return self.comparison


def service(comparison: FaceComparison) -> VerificationService:
    return VerificationService(StubValidator(), StubVerifier(comparison), 0.5)


@pytest.mark.parametrize(
    ("similarity", "outcome"),
    [
        (0.5, VerificationOutcome.MATCH),
        (0.9, VerificationOutcome.MATCH),
        (0.49, VerificationOutcome.NO_MATCH),
    ],
)
async def test_match_decision_includes_threshold_equality(
    similarity: float, outcome: VerificationOutcome
) -> None:
    result = await service(FaceComparison(1, 1, similarity)).verify(
        RawImage(b"selfie", "image/jpeg"),
        RawImage(b"document", "image/png"),
        DocumentType.CEDULA,
    )
    assert result.outcome == outcome
    assert result.threshold == 0.5
    assert result.document_type == DocumentType.CEDULA


@pytest.mark.parametrize(
    ("comparison", "code"),
    [
        (FaceComparison(0, 0, None), "selfie_no_face"),
        (FaceComparison(2, 0, None), "selfie_multiple_faces"),
        (FaceComparison(1, 0, None), "document_no_face"),
        (FaceComparison(1, 2, None), "document_multiple_faces"),
    ],
)
async def test_requires_exactly_one_face(comparison: FaceComparison, code: str) -> None:
    with pytest.raises(InvalidImageError, match="exactamente un rostro") as captured:
        await service(comparison).verify(
            RawImage(b"selfie", "image/jpeg"),
            RawImage(b"document", "image/png"),
            DocumentType.CARNE,
        )
    assert captured.value.code == code


async def test_propagates_quality_and_dependency_failures() -> None:
    low_quality = VerificationService(
        StubValidator(ImageRole.DOCUMENT),
        StubVerifier(FaceComparison(1, 1, 0.8)),
        0.5,
    )
    with pytest.raises(InvalidImageError, match="borrosa"):
        await low_quality.verify(
            RawImage(b"selfie", "image/jpeg"),
            RawImage(b"document", "image/png"),
            DocumentType.CARNE,
        )

    failure = DependencyUnavailableError("compreface_unavailable", "No disponible.")
    unavailable = VerificationService(StubValidator(), StubVerifier(failure=failure), 0.5)
    with pytest.raises(DependencyUnavailableError):
        await unavailable.verify(
            RawImage(b"selfie", "image/jpeg"),
            RawImage(b"document", "image/png"),
            DocumentType.CARNE,
        )

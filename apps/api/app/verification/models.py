from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol

from pydantic import BaseModel, Field


class DocumentType(StrEnum):
    CEDULA = "cedula"
    CARNE = "carne"
    LICENCIA_CONDUCCION = "licencia-conduccion"


class VerificationOutcome(StrEnum):
    MATCH = "match"
    NO_MATCH = "no_match"


class ImageRole(StrEnum):
    SELFIE = "selfie"
    DOCUMENT = "document"


@dataclass(frozen=True)
class RawImage:
    content: bytes
    media_type: str


@dataclass(frozen=True)
class ValidatedImage:
    content: bytes
    media_type: str
    width: int
    height: int


@dataclass(frozen=True)
class FaceComparison:
    source_face_count: int
    target_face_count: int
    similarity: float | None


class VerificationResponse(BaseModel):
    outcome: VerificationOutcome
    similarity: float = Field(ge=0, le=1)
    threshold: float = Field(ge=0, le=1)
    document_type: DocumentType


class ErrorDetail(BaseModel):
    code: str
    message: str
    retryable: bool


class VerificationError(Exception):
    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


class PayloadTooLargeError(VerificationError):
    pass


class UnsupportedMediaError(VerificationError):
    pass


class InvalidImageError(VerificationError):
    pass


class InvalidRequestError(VerificationError):
    pass


class DependencyUnavailableError(VerificationError):
    pass


class InvalidDependencyResponseError(VerificationError):
    pass


class ImageValidationPort(Protocol):
    def validate(self, image: RawImage, role: ImageRole) -> ValidatedImage: ...


class FaceVerificationPort(Protocol):
    async def verify(
        self, selfie: ValidatedImage, document: ValidatedImage
    ) -> FaceComparison: ...

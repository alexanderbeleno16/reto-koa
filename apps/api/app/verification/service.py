from anyio import to_thread

from .models import (
    DocumentType,
    FaceVerificationPort,
    ImageRole,
    ImageValidationPort,
    InvalidDependencyResponseError,
    InvalidImageError,
    RawImage,
    VerificationOutcome,
    VerificationResponse,
)


class VerificationService:
    def __init__(
        self,
        validator: ImageValidationPort,
        verifier: FaceVerificationPort,
        similarity_threshold: float,
    ) -> None:
        self.validator = validator
        self.verifier = verifier
        self.similarity_threshold = similarity_threshold

    async def verify(
        self, selfie: RawImage, document: RawImage, document_type: DocumentType
    ) -> VerificationResponse:
        validated_selfie = await to_thread.run_sync(
            self.validator.validate, selfie, ImageRole.SELFIE
        )
        validated_document = await to_thread.run_sync(
            self.validator.validate, document, ImageRole.DOCUMENT
        )
        comparison = await self.verifier.verify(validated_selfie, validated_document)
        if comparison.source_face_count != 1:
            code = (
                "selfie_no_face"
                if comparison.source_face_count == 0
                else "selfie_multiple_faces"
            )
            raise InvalidImageError(
                code,
                "La selfie debe contener exactamente un rostro.",
            )
        if comparison.target_face_count != 1:
            code = (
                "document_no_face"
                if comparison.target_face_count == 0
                else "document_multiple_faces"
            )
            raise InvalidImageError(
                code,
                "El documento debe contener exactamente un rostro.",
            )
        if comparison.similarity is None:
            raise InvalidDependencyResponseError(
                "invalid_compreface_response",
                "El servicio de verificación devolvió una respuesta inválida.",
                retryable=True,
            )
        outcome = (
            VerificationOutcome.MATCH
            if comparison.similarity >= self.similarity_threshold
            else VerificationOutcome.NO_MATCH
        )
        return VerificationResponse(
            outcome=outcome,
            similarity=comparison.similarity,
            threshold=self.similarity_threshold,
            document_type=document_type,
        )

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request

from .compreface import HttpxCompreFaceAdapter
from .image_validator import OpenCvImageValidator
from .models import (
    ErrorDetail,
    InvalidDependencyResponseError,
    InvalidImageError,
    InvalidRequestError,
    PayloadTooLargeError,
    UnsupportedMediaError,
    VerificationError,
    VerificationResponse,
)
from .multipart import (
    VerificationMultipartParser,
    get_verification_multipart_parser,
)
from .service import VerificationService
from .settings import VerificationSettings, get_settings

router = APIRouter(prefix="/api/v1")


def get_verification_service(
    settings: Annotated[VerificationSettings, Depends(get_settings)],
) -> VerificationService:
    return VerificationService(
        OpenCvImageValidator(settings),
        HttpxCompreFaceAdapter(settings),
        settings.similarity_threshold,
    )


@router.post("/verifications", response_model=VerificationResponse)
async def create_verification(
    request: Request,
    multipart_parser: Annotated[
        VerificationMultipartParser, Depends(get_verification_multipart_parser)
    ],
    service: Annotated[VerificationService, Depends(get_verification_service)],
) -> VerificationResponse:
    try:
        multipart = await multipart_parser.parse(request)
        return await service.verify(
            multipart.selfie,
            multipart.document,
            multipart.document_type,
        )
    except VerificationError as error:
        raise _to_http_error(error) from None


def _to_http_error(error: VerificationError) -> HTTPException:
    if isinstance(error, PayloadTooLargeError):
        status_code = 413
    elif isinstance(error, UnsupportedMediaError):
        status_code = 415
    elif isinstance(error, InvalidRequestError):
        status_code = 400
    elif isinstance(error, InvalidImageError):
        status_code = 422
    elif isinstance(error, InvalidDependencyResponseError):
        status_code = 502
    else:
        status_code = 503
    detail = ErrorDetail(
        code=error.code,
        message=error.message,
        retryable=error.retryable,
    )
    return HTTPException(status_code=status_code, detail=detail.model_dump())

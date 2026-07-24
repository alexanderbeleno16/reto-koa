from collections.abc import AsyncGenerator
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from python_multipart.exceptions import MultipartParseError
from starlette.datastructures import FormData, Headers, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .models import (
    DocumentType,
    InvalidRequestError,
    PayloadTooLargeError,
    RawImage,
)
from .settings import VerificationSettings, get_settings

INVALID_REQUEST_MESSAGE = "La solicitud no tiene el formato esperado."
IMAGE_TOO_LARGE_MESSAGE = "La imagen excede el tamaño permitido."


@dataclass(frozen=True)
class VerificationMultipartInput:
    selfie: RawImage
    document: RawImage
    document_type: DocumentType


class _ClosingMultiPartParser(MultiPartParser):
    """Isolate Starlette's request-local spool and error cleanup integration."""

    def __init__(
        self,
        headers: Headers,
        stream: AsyncGenerator[bytes, None],
        *,
        spool_max_size: int,
    ) -> None:
        if not isinstance(getattr(MultiPartParser, "spool_max_size", None), int):
            raise RuntimeError("Unsupported Starlette multipart spool policy.")
        self.spool_max_size = spool_max_size
        super().__init__(
            headers,
            stream,
            max_files=2,
            max_fields=1,
            max_part_size=64,
        )

    async def parse(self) -> FormData:
        try:
            return await super().parse()
        except BaseException:
            # Starlette 1.3 only closes these buffers for MultiPartException and
            # OSError. The ASGI size limiter raises a separate overflow signal.
            for file in self._files_to_close_on_error:
                file.close()
            raise


class VerificationMultipartParser:
    def __init__(self, settings: VerificationSettings) -> None:
        self.settings = settings

    async def parse(self, request: Request) -> VerificationMultipartInput:
        parser = _ClosingMultiPartParser(
            request.headers,
            request.stream(),
            spool_max_size=self.settings.max_request_bytes + 1,
        )
        try:
            form = await parser.parse()
        except (KeyError, MultiPartException, MultipartParseError, UnicodeError):
            raise _invalid_request() from None

        try:
            selfie, document, document_type = _extract_fields(form)
            selfie_content = await _read_bounded(selfie, self.settings.max_file_bytes)
            document_content = await _read_bounded(
                document, self.settings.max_file_bytes
            )
            return VerificationMultipartInput(
                selfie=RawImage(selfie_content, selfie.content_type or ""),
                document=RawImage(document_content, document.content_type or ""),
                document_type=document_type,
            )
        finally:
            await form.close()


def get_verification_multipart_parser(
    settings: Annotated[VerificationSettings, Depends(get_settings)],
) -> VerificationMultipartParser:
    return VerificationMultipartParser(settings)


def _extract_fields(form: FormData) -> tuple[UploadFile, UploadFile, DocumentType]:
    items = form.multi_items()
    expected_names = {"selfie", "document", "document_type"}
    if len(items) != 3 or {name for name, _value in items} != expected_names:
        raise _invalid_request()

    values = dict(items)
    selfie = values["selfie"]
    document = values["document"]
    document_type = values["document_type"]
    if (
        not isinstance(selfie, UploadFile)
        or not isinstance(document, UploadFile)
        or not isinstance(document_type, str)
    ):
        raise _invalid_request()
    try:
        parsed_document_type = DocumentType(document_type)
    except ValueError:
        raise _invalid_request() from None
    return selfie, document, parsed_document_type


async def _read_bounded(upload: UploadFile, max_file_bytes: int) -> bytes:
    content = bytearray()
    while chunk := await upload.read(min(64 * 1024, max_file_bytes - len(content) + 1)):
        content.extend(chunk)
        if len(content) > max_file_bytes:
            raise PayloadTooLargeError(
                "image_too_large",
                IMAGE_TOO_LARGE_MESSAGE,
            )
    return bytes(content)


def _invalid_request() -> InvalidRequestError:
    return InvalidRequestError("invalid_request", INVALID_REQUEST_MESSAGE)

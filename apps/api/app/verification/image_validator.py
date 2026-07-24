import struct
from io import BytesIO
from typing import cast

import cv2
import numpy as np
from numpy.typing import NDArray
from PIL import Image

from .models import (
    ImageRole,
    InvalidImageError,
    RawImage,
    UnsupportedMediaError,
    ValidatedImage,
)
from .settings import VerificationSettings

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
JPEG_SIGNATURE = b"\xff\xd8\xff"
JPEG_SOF_MARKERS = {
    0xC0,
    0xC1,
    0xC2,
    0xC3,
    0xC5,
    0xC6,
    0xC7,
    0xC9,
    0xCA,
    0xCB,
    0xCD,
    0xCE,
    0xCF,
}


class OpenCvImageValidator:
    def __init__(self, settings: VerificationSettings) -> None:
        self.settings = settings

    def validate(self, image: RawImage, role: ImageRole) -> ValidatedImage:
        actual_type = self._actual_media_type(image.content)
        if image.media_type not in {"image/jpeg", "image/png"} or image.media_type != actual_type:
            raise UnsupportedMediaError(
                "unsupported_image_type",
                "La imagen debe ser un archivo JPG o PNG válido.",
            )

        width, height = self._preflight_dimensions(image.content, actual_type)
        self._validate_dimensions(width, height)
        decoded = cv2.imdecode(np.frombuffer(image.content, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
        if decoded is None or decoded.size == 0:
            raise InvalidImageError("invalid_image", "No se pudo decodificar la imagen.")
        if decoded.shape[:2] != (height, width):
            raise InvalidImageError("invalid_image", "Las dimensiones de la imagen no son válidas.")

        decoded_array = np.asarray(decoded)
        if decoded_array.dtype != np.dtype(np.uint8):
            raise InvalidImageError(
                "unsupported_image_depth",
                "La profundidad de color de la imagen no es compatible.",
            )
        normalized = self._normalize_channels(
            cast("NDArray[np.uint8]", decoded_array)
        )
        oriented = _apply_orientation(normalized, _read_exif_orientation(image.content))
        oriented_height, oriented_width = oriented.shape[:2]
        self._validate_dimensions(oriented_width, oriented_height)
        self._validate_quality(oriented, role)
        success, encoded = cv2.imencode(
            ".jpg", oriented, [cv2.IMWRITE_JPEG_QUALITY, 90]
        )
        if not success:
            raise InvalidImageError("invalid_image", "No se pudo normalizar la imagen.")
        normalized_content = encoded.tobytes()
        if len(normalized_content) > self.settings.max_file_bytes:
            raise InvalidImageError(
                "normalized_image_too_large",
                "La imagen normalizada excede el tamaño permitido.",
            )
        return ValidatedImage(
            normalized_content,
            "image/jpeg",
            oriented_width,
            oriented_height,
        )

    @staticmethod
    def _actual_media_type(content: bytes) -> str:
        if content.startswith(PNG_SIGNATURE):
            return "image/png"
        if content.startswith(JPEG_SIGNATURE):
            return "image/jpeg"
        raise UnsupportedMediaError(
            "invalid_image_signature", "La firma del archivo no corresponde a JPG o PNG."
        )

    @staticmethod
    def _preflight_dimensions(content: bytes, media_type: str) -> tuple[int, int]:
        if media_type == "image/png":
            if len(content) < 24 or content[12:16] != b"IHDR":
                raise InvalidImageError("invalid_image", "El encabezado PNG no es válido.")
            return struct.unpack(">II", content[16:24])
        return _jpeg_dimensions(content)

    def _validate_dimensions(self, width: int, height: int) -> None:
        long_side, short_side = sorted((width, height), reverse=True)
        if (
            width <= 0
            or height <= 0
            or long_side > self.settings.max_long_side
            or short_side > self.settings.max_short_side
            or width * height > self.settings.max_pixels
        ):
            raise InvalidImageError(
                "invalid_image_dimensions",
                "Las dimensiones de la imagen exceden los límites permitidos.",
            )

    @staticmethod
    def _normalize_channels(decoded: NDArray[np.uint8]) -> NDArray[np.uint8]:
        if decoded.ndim == 2:
            return np.asarray(cv2.cvtColor(decoded, cv2.COLOR_GRAY2BGR), dtype=np.uint8)
        if decoded.ndim != 3:
            raise InvalidImageError(
                "unsupported_image_channels", "Los canales de la imagen no son compatibles."
            )
        if decoded.shape[2] == 3:
            return decoded.astype(np.uint8, copy=False)
        if decoded.shape[2] == 4:
            if not bool(np.all(decoded[:, :, 3] == 255)):
                raise InvalidImageError(
                    "nonopaque_image",
                    "La imagen debe ser completamente opaca.",
                )
            return np.asarray(cv2.cvtColor(decoded, cv2.COLOR_BGRA2BGR), dtype=np.uint8)
        raise InvalidImageError(
            "unsupported_image_channels", "Los canales de la imagen no son compatibles."
        )

    def _validate_quality(self, image: NDArray[np.uint8], role: ImageRole) -> None:
        sample_dimensions = _analysis_dimensions(
            image.shape[1],
            image.shape[0],
            self.settings.analysis_width,
        )
        sample = (
            image
            if sample_dimensions == (image.shape[1], image.shape[0])
            else cv2.resize(image, sample_dimensions)
        )
        luminance = (
            sample[:, :, 2].astype(np.float32) * 0.2126
            + sample[:, :, 1].astype(np.float32) * 0.7152
            + sample[:, :, 0].astype(np.float32) * 0.0722
        )
        average = float(np.mean(luminance))
        sharpness = float(cv2.Laplacian(luminance, cv2.CV_32F).var())
        prefix = role.value
        if average < self.settings.minimum_luminance:
            raise InvalidImageError(f"{prefix}_too_dark", "La imagen tiene muy poca iluminación.")
        if average > self.settings.maximum_luminance:
            raise InvalidImageError(
                f"{prefix}_too_bright", "La imagen tiene iluminación excesiva."
            )
        if sharpness < self.settings.minimum_sharpness:
            raise InvalidImageError(
                f"{prefix}_too_blurry", "La imagen no tiene suficiente nitidez."
            )


def _analysis_dimensions(width: int, height: int, max_side: int) -> tuple[int, int]:
    """Fit inside a strict bounding box without ever upscaling."""

    if max(width, height) <= max_side:
        return width, height
    if width >= height:
        return max_side, max(1, height * max_side // width)
    return max(1, width * max_side // height), max_side


def _jpeg_dimensions(content: bytes) -> tuple[int, int]:
    position = 2
    while position + 4 <= len(content):
        if content[position] != 0xFF:
            position += 1
            continue
        while position < len(content) and content[position] == 0xFF:
            position += 1
        if position >= len(content):
            break
        marker = content[position]
        position += 1
        if marker in {0x01, *range(0xD0, 0xDA)}:
            continue
        if position + 2 > len(content):
            break
        segment_length = int.from_bytes(content[position : position + 2], "big")
        if segment_length < 2 or position + segment_length > len(content):
            break
        if marker in JPEG_SOF_MARKERS:
            if segment_length < 7:
                break
            height = int.from_bytes(content[position + 3 : position + 5], "big")
            width = int.from_bytes(content[position + 5 : position + 7], "big")
            return width, height
        if marker == 0xDA:
            break
        position += segment_length
    raise InvalidImageError("invalid_image", "El encabezado JPEG no es válido.")


def _read_exif_orientation(content: bytes) -> int:
    try:
        with Image.open(BytesIO(content)) as image:
            orientation = image.getexif().get(274, 1)
    except (OSError, ValueError):
        return 1
    return orientation if isinstance(orientation, int) and 1 <= orientation <= 8 else 1


def _apply_orientation(
    image: NDArray[np.uint8], orientation: int
) -> NDArray[np.uint8]:
    if orientation == 2:
        result = cv2.flip(image, 1)
    elif orientation == 3:
        result = cv2.rotate(image, cv2.ROTATE_180)
    elif orientation == 4:
        result = cv2.flip(image, 0)
    elif orientation == 5:
        result = cv2.transpose(image)
    elif orientation == 6:
        result = cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
    elif orientation == 7:
        result = cv2.flip(cv2.transpose(image), -1)
    elif orientation == 8:
        result = cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
    else:
        result = image
    return np.ascontiguousarray(result, dtype=np.uint8)

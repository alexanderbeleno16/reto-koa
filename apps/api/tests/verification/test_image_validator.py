import struct
from io import BytesIO

import cv2
import numpy as np
import pytest
from PIL import Image

from app.verification.image_validator import (
    PNG_SIGNATURE,
    OpenCvImageValidator,
    _analysis_dimensions,
)
from app.verification.models import (
    ImageRole,
    InvalidImageError,
    RawImage,
    UnsupportedMediaError,
)
from app.verification.settings import VerificationSettings


def encoded_png(image: np.ndarray) -> bytes:
    success, content = cv2.imencode(".png", image)
    assert success
    return content.tobytes()


def encoded_oriented(image: np.ndarray, image_format: str) -> bytes:
    output = BytesIO()
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    exif = Image.Exif()
    exif[274] = 6
    Image.fromarray(rgb).save(output, format=image_format, exif=exif)
    return output.getvalue()


def checkerboard() -> np.ndarray:
    rows, columns = np.indices((240, 320))
    grid = (rows // 8 + columns // 8) % 2
    return np.where(grid[..., None] == 0, 80, 180).astype(np.uint8).repeat(3, axis=2)


def test_accepts_good_grayscale_bgr_and_bgra_images() -> None:
    validator = OpenCvImageValidator(VerificationSettings())
    gray = checkerboard()[:, :, 0]
    bgr = checkerboard()
    bgra = np.dstack([bgr, np.full(bgr.shape[:2], 255, dtype=np.uint8)])

    for image in (gray, bgr, bgra):
        result = validator.validate(
            RawImage(encoded_png(image), "image/png"), ImageRole.SELFIE
        )
        assert (result.width, result.height) == (320, 240)


@pytest.mark.parametrize(
    ("image", "code"),
    [
        (np.full((240, 320, 3), 10, dtype=np.uint8), "selfie_too_dark"),
        (np.full((240, 320, 3), 240, dtype=np.uint8), "selfie_too_bright"),
        (np.full((240, 320, 3), 128, dtype=np.uint8), "selfie_too_blurry"),
    ],
)
def test_rejects_bad_quality(image: np.ndarray, code: str) -> None:
    with pytest.raises(InvalidImageError) as captured:
        OpenCvImageValidator(VerificationSettings()).validate(
            RawImage(encoded_png(image), "image/png"), ImageRole.SELFIE
        )
    assert captured.value.code == code


def test_rejects_wrong_media_signature_spoof_and_malformed_bytes() -> None:
    validator = OpenCvImageValidator(VerificationSettings())
    content = encoded_png(checkerboard())
    for image in (
        RawImage(content, "image/gif"),
        RawImage(content, "image/jpeg"),
        RawImage(b"GIF89a", "image/png"),
    ):
        with pytest.raises(UnsupportedMediaError):
            validator.validate(image, ImageRole.DOCUMENT)

    malformed = PNG_SIGNATURE + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 320, 240)
    with pytest.raises(InvalidImageError, match="decodificar"):
        validator.validate(RawImage(malformed, "image/png"), ImageRole.DOCUMENT)


def test_rejects_dimensions_before_decode(monkeypatch: pytest.MonkeyPatch) -> None:
    content = PNG_SIGNATURE + struct.pack(">I", 13) + b"IHDR" + struct.pack(">II", 1920, 1081)
    decode = pytest.MonkeyPatch()
    called = False

    def fail_decode(*_args: object) -> None:
        nonlocal called
        called = True

    monkeypatch.setattr(cv2, "imdecode", fail_decode)
    with pytest.raises(InvalidImageError) as captured:
        OpenCvImageValidator(VerificationSettings()).validate(
            RawImage(content, "image/png"), ImageRole.DOCUMENT
        )
    assert captured.value.code == "invalid_image_dimensions"
    assert called is False
    decode.undo()


def test_rejects_unsupported_channels(monkeypatch: pytest.MonkeyPatch) -> None:
    content = encoded_png(checkerboard())
    monkeypatch.setattr(
        cv2, "imdecode", lambda *_args: np.zeros((240, 320, 5), dtype=np.uint8)
    )
    with pytest.raises(InvalidImageError) as captured:
        OpenCvImageValidator(VerificationSettings()).validate(
            RawImage(content, "image/png"), ImageRole.DOCUMENT
        )
    assert captured.value.code == "unsupported_image_channels"


def test_rejects_16_bit_images_before_uint8_conversion() -> None:
    image = np.full((240, 320), 32768, dtype=np.uint16)

    with pytest.raises(InvalidImageError) as captured:
        OpenCvImageValidator(VerificationSettings()).validate(
            RawImage(encoded_png(image), "image/png"), ImageRole.DOCUMENT
        )

    assert captured.value.code == "unsupported_image_depth"


def test_rejects_nonopaque_alpha_but_deliberately_allows_opaque_bgra() -> None:
    bgr = checkerboard()
    nonopaque = np.dstack([bgr, np.full(bgr.shape[:2], 255, dtype=np.uint8)])
    nonopaque[0, 0, 3] = 254

    with pytest.raises(InvalidImageError) as captured:
        OpenCvImageValidator(VerificationSettings()).validate(
            RawImage(encoded_png(nonopaque), "image/png"), ImageRole.DOCUMENT
        )
    assert captured.value.code == "nonopaque_image"

    opaque = np.dstack([bgr, np.full(bgr.shape[:2], 255, dtype=np.uint8)])
    result = OpenCvImageValidator(VerificationSettings()).validate(
        RawImage(encoded_png(opaque), "image/png"), ImageRole.DOCUMENT
    )
    assert (result.width, result.height) == (320, 240)


def test_quality_sampling_bounds_a_1_by_1920_image_without_upscaling(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    resize_calls: list[tuple[int, int]] = []
    real_resize = cv2.resize

    def bounded_resize(
        image: np.ndarray, dimensions: tuple[int, int]
    ) -> np.ndarray:
        resize_calls.append(dimensions)
        return real_resize(image, dimensions)

    monkeypatch.setattr(cv2, "resize", bounded_resize)
    image = np.full((1920, 1), 128, dtype=np.uint8)
    result = OpenCvImageValidator(
        VerificationSettings(
            VERIFICATION_MINIMUM_LUMINANCE=0,
            VERIFICATION_MAXIMUM_LUMINANCE=255,
            VERIFICATION_MINIMUM_SHARPNESS=0,
        )
    ).validate(RawImage(encoded_png(image), "image/png"), ImageRole.DOCUMENT)

    assert (result.width, result.height) == (1, 1920)
    assert resize_calls == [(1, 160)]


@pytest.mark.parametrize(
    ("width", "height", "max_side", "expected"),
    [
        (1, 1920, 160, (1, 160)),
        (1920, 1, 160, (160, 1)),
        (320, 240, 160, (160, 120)),
        (80, 60, 160, (80, 60)),
    ],
)
def test_analysis_dimensions_never_upscale_or_exceed_the_bounding_box(
    width: int,
    height: int,
    max_side: int,
    expected: tuple[int, int],
) -> None:
    dimensions = _analysis_dimensions(width, height, max_side)

    assert dimensions == expected
    assert dimensions[0] <= min(width, max_side)
    assert dimensions[1] <= min(height, max_side)


@pytest.mark.parametrize(
    ("image_format", "media_type"),
    [("JPEG", "image/jpeg"), ("PNG", "image/png")],
)
def test_normalizes_exif_orientation_and_strips_metadata(
    image_format: str, media_type: str
) -> None:
    original = encoded_oriented(checkerboard(), image_format)

    result = OpenCvImageValidator(VerificationSettings()).validate(
        RawImage(original, media_type), ImageRole.DOCUMENT
    )

    assert (result.width, result.height) == (240, 320)
    assert result.content != original
    with Image.open(BytesIO(result.content)) as normalized:
        assert normalized.size == (240, 320)
        assert normalized.getexif().get(274) is None

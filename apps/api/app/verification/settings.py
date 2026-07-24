from functools import lru_cache
from typing import Annotated, Self

from pydantic import AliasChoices, BeforeValidator, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _blank_to_none(value: object) -> object:
    return None if value == "" else value


OptionalProbability = Annotated[float | None, BeforeValidator(_blank_to_none)]


class VerificationSettings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    compreface_base_url: str = Field(
        "http://compreface-api:8080", validation_alias="COMPREFACE_BASE_URL"
    )
    compreface_api_key: SecretStr | None = Field(
        None, validation_alias="COMPREFACE_API_KEY"
    )
    similarity_threshold: float = Field(
        0.5, ge=0, le=1, validation_alias="COMPREFACE_SIMILARITY_THRESHOLD"
    )
    detector_probability_threshold: OptionalProbability = Field(
        None,
        ge=0,
        le=1,
        validation_alias=AliasChoices(
            "COMPREFACE_DETECTOR_PROBABILITY_THRESHOLD",
            "VERIFICATION_DETECTOR_PROBABILITY_THRESHOLD",
        ),
    )
    connect_timeout_seconds: float = Field(
        5, gt=0, validation_alias="COMPREFACE_CONNECT_TIMEOUT_SECONDS"
    )
    read_timeout_seconds: float = Field(
        15, gt=0, validation_alias="COMPREFACE_READ_TIMEOUT_SECONDS"
    )
    write_timeout_seconds: float = Field(
        15, gt=0, validation_alias="COMPREFACE_WRITE_TIMEOUT_SECONDS"
    )
    pool_timeout_seconds: float = Field(
        5, gt=0, validation_alias="COMPREFACE_POOL_TIMEOUT_SECONDS"
    )
    total_deadline_seconds: float = Field(
        20, gt=0, validation_alias="COMPREFACE_TOTAL_DEADLINE_SECONDS"
    )
    max_response_bytes: int = Field(
        256 * 1024,
        gt=0,
        validation_alias="COMPREFACE_MAX_RESPONSE_BYTES",
    )
    max_file_bytes: int = Field(
        5 * 1024 * 1024, gt=0, validation_alias="VERIFICATION_MAX_FILE_BYTES"
    )
    max_request_bytes: int = Field(
        11 * 1024 * 1024,
        gt=0,
        validation_alias="VERIFICATION_MAX_REQUEST_BYTES",
    )
    max_long_side: int = Field(
        1920, gt=0, validation_alias="VERIFICATION_MAX_LONG_SIDE"
    )
    max_short_side: int = Field(
        1080, gt=0, validation_alias="VERIFICATION_MAX_SHORT_SIDE"
    )
    max_pixels: int = Field(
        1920 * 1080, gt=0, validation_alias="VERIFICATION_MAX_PIXELS"
    )
    analysis_width: int = Field(
        160, gt=0, validation_alias="VERIFICATION_ANALYSIS_WIDTH"
    )
    minimum_luminance: float = Field(
        65, ge=0, le=255, validation_alias="VERIFICATION_MINIMUM_LUMINANCE"
    )
    maximum_luminance: float = Field(
        220, ge=0, le=255, validation_alias="VERIFICATION_MAXIMUM_LUMINANCE"
    )
    minimum_sharpness: float = Field(
        120, ge=0, validation_alias="VERIFICATION_MINIMUM_SHARPNESS"
    )

    @model_validator(mode="after")
    def validate_limits(self) -> Self:
        if self.max_request_bytes <= self.max_file_bytes * 2:
            raise ValueError("Request limit must include overhead beyond both image limits.")
        if self.minimum_luminance > self.maximum_luminance:
            raise ValueError("Minimum luminance cannot exceed maximum luminance.")
        return self


@lru_cache
def get_settings() -> VerificationSettings:
    return VerificationSettings()  # type: ignore[call-arg]

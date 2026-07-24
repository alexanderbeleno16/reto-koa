from app.verification.settings import VerificationSettings


def test_operational_limits_and_optional_detector_threshold_are_configurable() -> None:
    settings = VerificationSettings(
        COMPREFACE_CONNECT_TIMEOUT_SECONDS="4",
        COMPREFACE_READ_TIMEOUT_SECONDS="12",
        COMPREFACE_WRITE_TIMEOUT_SECONDS="13",
        COMPREFACE_POOL_TIMEOUT_SECONDS="3",
        COMPREFACE_TOTAL_DEADLINE_SECONDS="20",
        COMPREFACE_MAX_RESPONSE_BYTES="65536",
        COMPREFACE_DETECTOR_PROBABILITY_THRESHOLD="",
        VERIFICATION_MAX_FILE_BYTES="100",
        VERIFICATION_MAX_REQUEST_BYTES="250",
        VERIFICATION_MAX_LONG_SIDE="1000",
        VERIFICATION_MAX_SHORT_SIDE="700",
        VERIFICATION_MAX_PIXELS="700000",
        VERIFICATION_ANALYSIS_WIDTH="120",
        VERIFICATION_MINIMUM_LUMINANCE="60",
        VERIFICATION_MAXIMUM_LUMINANCE="210",
        VERIFICATION_MINIMUM_SHARPNESS="110",
    )

    assert settings.detector_probability_threshold is None
    assert settings.max_request_bytes == 250
    assert settings.max_request_bytes > settings.max_file_bytes * 2
    assert settings.minimum_sharpness == 110
    assert settings.total_deadline_seconds == 20
    assert settings.max_response_bytes == 65536

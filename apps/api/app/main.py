from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.verification.request_limit import RequestBodyLimitMiddleware
from app.verification.router import router as verification_router
from app.verification.settings import VerificationSettings, get_settings


def create_app(settings: VerificationSettings | None = None) -> FastAPI:
    runtime_settings = settings if settings is not None else get_settings()
    application = FastAPI()

    def runtime_settings_provider() -> VerificationSettings:
        return runtime_settings

    application.dependency_overrides[get_settings] = runtime_settings_provider
    application.add_middleware(
        RequestBodyLimitMiddleware,
        settings=runtime_settings,
    )
    application.include_router(verification_router)

    @application.exception_handler(RequestValidationError)
    async def validation_error(
        _request: Request, _error: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "detail": {
                    "code": "invalid_request",
                    "message": "La solicitud no tiene el formato esperado.",
                    "retryable": False,
                }
            },
        )

    @application.get("/api/v1/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    return application


app = create_app()

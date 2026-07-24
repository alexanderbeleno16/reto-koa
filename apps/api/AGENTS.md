# FastAPI service rules

These rules refine the root contract for `apps/api`.

## API and architecture

- Keep application routes under `/api/v1`. The current project-defined surface is only `GET /api/v1/health`.
- Add small ports and adapters only for implemented use cases. Do not speculate an ORM, repository layer, database, queue, or generic Clean Architecture tree.
- Keep HTTP parsing and status mapping at the FastAPI edge. Keep validation and outcome decisions independent from FastAPI, HTTPX, OpenCV, and CompreFace payloads.
- Bound input size, decoded image dimensions, CPU work, connect time, and response time.
- Do not retry biometric POSTs automatically. Return normalized degraded outcomes for dependency failure or timeout.

## Python and tests

- Use uv with Python 3.12. Keep `pyproject.toml` and `uv.lock` synchronized and use frozen lock verification.
- Keep normal tests Docker-independent. Stub outbound ports in unit/application tests; run live gateway or CompreFace checks only as explicit smoke tests.
- Run from `apps/api`:

```powershell
uv run --frozen --no-sync ruff check .
uv run --frozen --no-sync mypy app
uv run --frozen --no-sync pytest
```

## Security and runtime

- Never log or return images, embeddings, keys, credentials, multipart bodies, or raw vendor payloads.
- Log only safe correlation, timing, dependency status, and normalized outcomes.
- Keep secrets in runtime configuration. The CompreFace key is backend-only.
- Keep the project API container non-root and un-published on the internal network.
- Treat `/api/v1/health` as API liveness; add a separate bounded readiness contract before claiming biometric readiness.

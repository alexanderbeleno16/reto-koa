---
name: reto-koa-fastapi-backend
description: Build, test, or review the Python 3.12 FastAPI service in apps/api. Trigger for /api/v1 routes, Pydantic contracts, verification use cases, external biometric adapters, uv dependency work, Ruff, strict mypy, pytest, API health, error handling, or backend observability in this repository.
---

# Reto KOA FastAPI Backend

Treat `apps/api/AGENTS.md` as authoritative for persistent API, architecture, security, and runtime constraints.

## Execute the change

1. Read `apps/api/AGENTS.md`, `apps/api/pyproject.toml`, and the affected API/tests.
2. Confirm the current HTTP surface and write the use-case input, normalized outcomes, and failure mapping before adding a route.
3. Introduce a small port only when a concrete use case makes an outbound call; keep HTTP/vendor details in its adapter.
4. Keep CPU-heavy image work off the event loop and bound all new input or dependency work.
5. Load `reto-koa-biometric-verification` for OpenCV, CompreFace, thresholds, face counts, retention, or sensitive observability.
6. Add dependencies through uv only when failing tests require them; keep the lock synchronized.

## Test the boundary

Prefer behavior tests that stub outbound ports. Keep normal verification independent from Docker and use the explicit gateway smoke only for delivery-boundary work.

Run from `apps/api` without syncing or installing:

```powershell
uv run --frozen --no-sync ruff check .
uv run --frozen --no-sync mypy app
uv run --frozen --no-sync pytest
```

For an explicit gateway smoke, return to the repository root and use:

```powershell
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode gateway
```

Classify pinned-toolchain or missing-environment preflight failures as environment failures. Leave arbitrary command failures unclassified until diagnostics establish the cause.

## Provenance

Heavily adapt [`fastapi-python`](https://skills.sh/mindrally/skills/fastapi-python) (Apache-2.0) to this deliberately small service. Repository evidence overrides generic database, cache, and microservice advice.

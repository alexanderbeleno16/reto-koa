# Identity verification challenge

Minimal polyglot monorepo scaffold for an Angular web application, a FastAPI service, and a local CompreFace 1.2.0 stack.

## Current boundary

- `apps/web` is an empty Angular 22 standalone shell with routing.
- `apps/api` exposes only `GET /api/v1/health`; this endpoint reports API
  liveness, not aggregate CompreFace readiness.
- CompreFace is self-hosted but is **not integrated with the API yet**.
- No camera, document capture, face-verification adapter, or placeholder biometric result is implemented.

`GET /api/v1/health` is the only application-defined endpoint. FastAPI still
provides its framework-generated `/docs` and `/openapi.json` routes on the
internal API service; the current Nginx configuration proxies only `/api/`, so
those routes are not publicly exposed through the gateway.

## Architecture direction

- Angular owns transient UI and capture-flow state.
- The future FastAPI verification use case depends on small ports, not directly
  on computer-vision or face-matching libraries.
- OpenCV and CompreFace return as outbound adapters when RED tests require their
  behavior.
- Repositories, an ORM, and full Clean Architecture layers stay out until real
  persistence or additional use cases justify them.

## Current dependencies

- Web: Angular framework, router, RxJS, and build/test tooling.
- API runtime: `fastapi[standard]`.
- API development: pytest, HTTPX for project-owned tests and gateway smoke,
  Ruff, mypy, and coverage tooling.

MediaPipe, OpenCV, NumPy, configuration adapters, and other planned stack
dependencies are intentionally not declared for the current health-only
scaffold. They return alongside their adapters under failing tests, not before.

## Requirements

- Node.js `22.22.3` and npm `10.9.8`
- uv `0.8.17` with uv-managed CPython `3.12.11`
- Docker Desktop with at least **6 GiB** allocated to Docker; **8 GiB is recommended**

The memory recommendation comes from the isolated CompreFace spike documented in [`docs/compreface-spike.md`](docs/compreface-spike.md).

On Windows PowerShell, use `npm.cmd` and `npx.cmd`; invoking the PowerShell shims can be blocked by the machine's execution policy. Do not weaken that policy.

## Local development

```powershell
# Web
Set-Location apps/web
npm.cmd ci
npm.cmd run build
npm.cmd test -- --watch=false

# API
Set-Location ../api
uv sync --python 3.12.11 --all-groups
uv run ruff check .
uv run mypy app
uv run pytest
uv run fastapi dev app/main.py
```

The dependency lockfiles are `apps/web/package-lock.json` and `apps/api/uv.lock`.

## Docker Compose

Copy `.env.example` to `.env` and set a unique, non-default
`COMPREFACE_POSTGRES_PASSWORD`. Compose rejects a missing or blank password.
Then run:

```powershell
docker compose up --build
```

The application is available at `http://localhost:8080` by default. Nginx proxies `/api/` to the internal FastAPI service, so the health endpoint is:

```text
http://localhost:8080/api/v1/health
```

Only the web gateway is publicly bound. The CompreFace setup UI is disabled by
default. Start it explicitly for local provisioning:

```powershell
docker compose --profile setup up -d compreface-fe
```

The setup UI is then available only on the loopback interface at
`http://127.0.0.1:18000`. Create the CompreFace application and VERIFY service,
place the generated key in `COMPREFACE_API_KEY` locally, and stop the setup UI
when provisioning is complete:

```powershell
docker compose --profile setup stop compreface-fe
```

The current API does not read that key yet. CompreFace-aware readiness will be
added with the future adapter; API startup intentionally remains independent.

CompreFace startup is heavy: its core health check allows a 75-second cold-start
period before bounded retries. The upstream API and admin images are opaque
vendor images that declare no non-root user, so they still run as root on the
internal-only network. Their Compose entrypoints remove the vendor's JDWP debug
listener. Those Java containers did not demonstrate graceful termination in the
spike, so use a bounded Compose stop timeout and do not interpret exit code 137
alone as an OOM without checking `OOMKilled`.

## Gateway smoke test

The normal API tests do not require Docker. The explicit smoke test verifies the
public `/api/v1/health` route through Nginx:

```powershell
$env:APP_PORT = '18080'
docker compose up -d --build --no-deps --wait --wait-timeout 60 api web
$env:GATEWAY_BASE_URL = "http://localhost:$env:APP_PORT"
Set-Location apps/api
uv run pytest smoke/test_gateway.py
Set-Location ../..
docker compose stop web api
```

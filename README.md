# Identity verification challenge

Minimal polyglot monorepo scaffold for an Angular web application, a FastAPI service, and a local CompreFace 1.2.0 stack.

## Current boundary

- `apps/web` is an Angular 22 standalone identity-verification shell. It
  implements the guarded four-step UI model, responsive KOA visual system,
  camera-permission gate, local MediaPipe guidance, and in-memory JPEG capture
  for the selfie and document-photo steps. Steps 1–3 retain both captured
  `Blob` values and the selected document type; Step 4 remains an honest
  comparison-pending placeholder and no data is submitted to a server.
- `apps/api` exposes `GET /api/v1/health` and a bounded
  `POST /api/v1/verifications` multipart boundary for server-side image
  validation and CompreFace 1:1 comparison. Health still reports API liveness,
  not aggregate CompreFace readiness.
- The Angular flow does not submit its captures to that endpoint yet. Browser
  checks remain capture guidance rather than liveness or identity verification.

FastAPI still provides its framework-generated `/docs` and `/openapi.json`
routes on the internal API service; the current Nginx configuration proxies
only `/api/`, so those routes are not publicly exposed through the gateway.

## Architecture direction

- Angular owns transient UI and capture-flow state.
- The FastAPI verification use case depends on small image-validation and
  face-verification ports. OpenCV and CompreFace remain isolated adapters.
- Repositories, an ORM, and full Clean Architecture layers stay out until real
  persistence or additional use cases justify them.

## Current dependencies

- Web: Angular standalone components and signals, browser-native camera APIs,
  RxJS, `@mediapipe/tasks-vision`, a local official BlazeFace short-range
  model, and build/test tooling. No external font or network-hosted camera
  runtime is required.
- API runtime: `fastapi[standard]`, HTTPX, headless OpenCV, NumPy, Pillow,
  pydantic-settings, and python-multipart.
- API development: pytest, Ruff, mypy, and coverage tooling.

The Angular asset pipeline copies all six MediaPipe WASM loader/binary variants
for browser compatibility; MediaPipe selects only one variant at runtime. This
keeps inference local, but adds about 33.8 MB of static build assets (the
selected runtime variant is about 11.15 MB, plus its loader and the model).
Capture thresholds still require calibration on representative devices and
lighting. Camera availability, browser permission prompts, autoplay policies,
decoder support, and device performance can still prevent local capture; the
UI reports these failures and offers a camera restart, but it cannot override
browser or operating-system controls. Captures are downscaled to a bounded
in-memory JPEG and are discarded on reload; the Angular flow does not upload
them yet.

## Requirements

- Node.js `22.22.3` and npm `10.9.8`
- uv `0.8.17` with uv-managed CPython `3.12.11`
- Docker Desktop with at least **6 GiB** allocated to Docker; **8 GiB is recommended**

The memory recommendation comes from the isolated CompreFace spike documented in [`docs/compreface-spike.md`](docs/compreface-spike.md).

On Windows PowerShell, use `npm.cmd` and `npx.cmd`; invoking the PowerShell shims can be blocked by the machine's execution policy. Do not weaken that policy.

## Local development

Install the host dependencies and run the deterministic checks from the
repository root:

```powershell
# Web
Set-Location apps/web
npm.cmd ci
npm.cmd run build
npm.cmd run test:ci

# API
Set-Location ../api
uv sync --python 3.12.11 --all-groups
uv run --frozen --no-sync ruff check .
uv run --frozen --no-sync mypy app
uv run --frozen --no-sync pytest
```

Run the API and Angular development server in separate PowerShell terminals,
starting each terminal at the repository root:

```powershell
# API terminal
Set-Location apps/api
uv run --frozen --no-sync fastapi dev app/main.py --host 127.0.0.1 --port 8001
```

```powershell
# Web terminal
Set-Location apps/web
npm.cmd start
```

The Angular development proxy sends nested `/api/**` requests, including
`/api/v1/verifications`, to `http://127.0.0.1:8001`. It is only a local
`ng serve` setting; Docker Compose and Nginx keep using the API container's
internal port 8000. Angular reads `apps/web/proxy.conf.json` when the
development server starts, so after any proxy configuration change, stop the
existing process with `Ctrl+C` and run `npm.cmd start` again.

The dependency lockfiles are `apps/web/package-lock.json` and `apps/api/uv.lock`.

## Docker Compose

Copy `.env.example` to `.env`, set a unique, non-default
`COMPREFACE_POSTGRES_PASSWORD`, and add the VERIFY service
`COMPREFACE_API_KEY`. Compose rejects either missing or blank secret.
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

The API settings load without a key, preserving the liveness contract for
direct development; verification then returns a normalized configuration
error. Compose requires the key before starting the integrated stack.

`.env.example` lists the verification request/file limits, dimensions, quality
thresholds, detector confidence, phase timeouts, end-to-end CompreFace
deadline, and maximum response size. The default total request limit is 11 MiB:
enough for two 5 MiB images plus multipart overhead, and equal to Nginx
`client_max_body_size`. Keep those two values synchronized when rebuilding the
gateway. Nginx streams API bodies without request buffering; the API rejects
an oversized declared `Content-Length` before multipart parsing. A chunked
request can begin multipart parsing, but the ASGI limit interrupts it as soon
as the cumulative body exceeds the configured maximum; the request-local
parser then immediately closes every partial in-memory upload buffer. Accepted
images are orientation-normalized and re-encoded without EXIF or other source
metadata before CompreFace receives them.

The default `COMPREFACE_SIMILARITY_THRESHOLD=0.5` is only a configurable,
provisional starting point. It requires calibration against a representative,
consented evaluation set and documented false-accept/false-reject tradeoffs.
Crossing that threshold does not by itself establish identity or liveness.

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

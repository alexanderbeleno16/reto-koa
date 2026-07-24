# CompreFace 1.2.0 spike

## Decision

**GO for the technical-challenge prototype.**

The official CPU stack reached readiness and a documented 1:1 verification request succeeded with HTTP 200, similarity `1.0`, and two copies of the same fully synthetic, non-real-person portrait.

Constraints for the implementation:

- Readiness takes about one minute even though the login page responds much earlier.
- The request-window stack peak was about **4.75 GiB RAM**.
- Service/API-key provisioning is manual in the official UI.
- CompreFace 1.2.0 is from 2023 and needs dependency/maintenance review beyond this challenge.
- API/admin shutdown is forced after the Compose timeout; it is not graceful.
- CompreFace is a biometric dependency: use consent-safe inputs, bounded timeouts, no blind retry, and no image/key/embedding logging.

No Angular or FastAPI application was scaffolded during this gate.

## Current repository integration

The statement above records the historical spike boundary. The repository now
integrates the verified dependency:

- Angular automatically submits the in-memory selfie, document image, and
  selected document type when Step 4 begins.
- FastAPI validates the images and calls CompreFace through
  `HttpxCompreFaceAdapter`.
- A missing or blank `COMPREFACE_API_KEY` preserves API liveness but yields the
  typed `compreface_unconfigured` outcome when verification is attempted.
- Browser MediaPipe, lighting, and sharpness checks remain capture guidance,
  not liveness detection or identity verification.

## Toolchain gate

The repository was initialized on `main` with no commit.

| Tool | Verified version | Launcher contract |
| --- | --- | --- |
| Git | 2.50.0 | Sandbox checks use a per-command `safe.directory`; do not change global Git config. |
| Node | 22.22.3 | Select with `nvm use 22.22.3`. |
| npm / npx | 10.9.8 | Use `npm.cmd` and `npx.cmd`; do not weaken PowerShell execution policy for `npm.ps1`. |
| uv | 0.8.17 | Owns the project Python selection. |
| Python | 3.12.11 | Run through uv; use the `python` executable selected by uv, never `py`. |
| Global Python | 3.13.6 | Remained unchanged and is not the backend runtime. |

Safe version probes:

```powershell
nvm use 22.22.3
node --version
npm.cmd --version
npx.cmd --version

uv python find 3.12.11
uv run --python 3.12.11 python --version
python --version # only confirms that the unrelated global interpreter is unchanged
```

## Official release

- [CompreFace 1.2.0](https://github.com/exadel-inc/CompreFace/releases/tag/v1.2.0), the latest stable release, published August 22, 2023.
- Asset: `CompreFace_1.2.0.zip`
- Official URL: `https://github.com/exadel-inc/CompreFace/releases/download/v1.2.0/CompreFace_1.2.0.zip`
- Observed archive SHA-256: `2E798DB4F4125ADEB7732E34DAFB4CD88181F84B28CA20583D81BA1FB3406E30`
- Installation method: extract the archive and run its Docker Compose file, as described in the [official Windows instructions](https://github.com/exadel-inc/CompreFace/tree/v1.2.0#to-get-started-windows).

The spike lived only at `C:\tmp\reto-koa-compreface-spike`. No CompreFace source or biometric fixture was copied into this repository.

## Isolated port-18000 reproduction

Port `8000` was already owned by an unrelated `backend:latest` container. It was not stopped or modified. The original release file remained untouched; a temp-only copy changed exactly one host mapping from `8000:80` to `18000:80`.

```powershell
$root = [System.IO.Path]::GetFullPath('C:\tmp\reto-koa-compreface-spike')
if ($root -ine 'C:\tmp\reto-koa-compreface-spike') {
  throw "Unexpected spike path: $root"
}

$url = 'https://github.com/exadel-inc/CompreFace/releases/download/v1.2.0/CompreFace_1.2.0.zip'
$zip = Join-Path $root 'CompreFace_1.2.0.zip'

New-Item -ItemType Directory -Path $root -ErrorAction Stop
Invoke-WebRequest -Uri $url -OutFile $zip
Expand-Archive -LiteralPath $zip -DestinationPath $root

$official = Join-Path $root 'docker-compose.yml'
$spike = Join-Path $root 'docker-compose.spike.yml'
Copy-Item -LiteralPath $official -Destination $spike

$composeText = Get-Content -LiteralPath $spike -Raw
if (([regex]::Matches($composeText, '"8000:80"')).Count -ne 1) {
  throw 'Expected exactly one official 8000:80 mapping'
}
$composeText.Replace('"8000:80"', '"18000:80"') |
  Set-Content -LiteralPath $spike -NoNewline -Encoding utf8

docker compose -f $spike --env-file "$root\.env" pull
docker compose -f $spike --env-file "$root\.env" up -d --pull never
```

The cold image pull took **175.21 s**. The first `up -d` returned in **3.04 s** and full readiness took **59.54 s**.

## Readiness contract and probes

A subsequent start reached the same full-readiness gate in **56.632 s**. `/login` already returned HTTP 200 after about 3.5 s while `compreface-core` was still starting. Therefore, UI availability alone is not readiness.

The bounded probe was: maximum 180 seconds, five-second interval, no unbounded retry. Readiness required:

1. all five containers in `running` state;
2. `compreface-core` health status `healthy`;
3. current API/admin startup completion in their logs;
4. `http://127.0.0.1:18000/login` returning HTTP 200.

Useful probes:

```powershell
$root = 'C:\tmp\reto-koa-compreface-spike'
$compose = "$root\docker-compose.spike.yml"

docker compose -f $compose --env-file "$root\.env" ps
docker inspect compreface-core `
  --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}'
curl.exe --max-time 3 --fail --silent --output NUL `
  --write-out '%{http_code}' http://127.0.0.1:18000/login
docker logs --since 2m compreface-api
docker logs --since 2m compreface-admin
docker stats --no-stream `
  --format '{{.Name}}|cpu={{.CPUPerc}}|mem={{.MemUsage}}'
```

The measured readiness loop was equivalent to:

```powershell
$containers = @(
  'compreface-postgres-db',
  'compreface-api',
  'compreface-admin',
  'compreface-ui',
  'compreface-core'
)
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$isReady = $false

do {
  $states = @{}
  foreach ($name in $containers) {
    $states[$name] = docker inspect $name `
      --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'
  }

  $allRunning = @(
    $states.Values | Where-Object { $_ -notlike 'running|*' }
  ).Count -eq 0
  $coreHealthy = $states['compreface-core'] -eq 'running|healthy'
  $loginStatus = curl.exe --max-time 3 --silent --output NUL `
    --write-out '%{http_code}' http://127.0.0.1:18000/login
  $apiStarted = (
    (docker logs --since 3m compreface-api 2>&1) -join "`n"
  ) -match 'Started TrainServiceApplication in'
  $adminStarted = (
    (docker logs --since 3m compreface-admin 2>&1) -join "`n"
  ) -match 'Started FrsApplication in'

  $isReady = $allRunning -and $coreHealthy -and
    $apiStarted -and $adminStarted -and $loginStatus -eq '200'
  if (-not $isReady) {
    Start-Sleep -Seconds 5
  }
} while (-not $isReady -and $watch.Elapsed.TotalSeconds -lt 180)

$watch.Stop()
if (-not $isReady) {
  throw 'CompreFace failed the bounded 180-second readiness gate'
}
$watch.ElapsedMilliseconds
```

The core healthcheck repeatedly returned `{"status":"OK"}`. PostgreSQL reported ready; current API/admin processes completed startup; no container restarted or reported OOM during the run.

## UI provisioning and secret boundary

Provisioning used the official CompreFace UI only:

1. Open `/sign-up` and create a temporary local account.
2. Disable optional anonymous statistics before submitting.
3. In the first-run wizard, enter an application name and select **Next**.
4. Enter a service name, select service type **VERIFICATION** as named in the
   [official v1.2.0 UI documentation](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/docs/Face-services-and-plugins.md#face-verification),
   and select **Create Service**.
5. Open **Dashboard** for that service and copy the generated API key.
6. Store the key only in backend runtime configuration.

The successful smoke request used application `reto-koa-spike-private` and service `verification-smoke`. The service key and local account password were not added to this file, Git, command history, or request output.

The extracted official `.env` contains development-only PostgreSQL credentials. Those authenticate the bundled database; they are **not** a CompreFace service API key. Replace them for the integrated stack.

Put the generated service key in the uncommitted backend
`COMPREFACE_API_KEY` environment value. FastAPI reads it at runtime and
`HttpxCompreFaceAdapter` sends it as `x-api-key`; Angular must never receive
it. A missing or blank value is accepted for provisioning and API liveness,
but a verification attempt returns the typed `compreface_unconfigured`
outcome. Use an orchestrator secret or secret manager outside the challenge.

## Real synthetic verification

The request used the documented [Face Verification Service endpoint](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/docs/Rest-API-description.md#face-verification-service), a 60-second hard client timeout, and no automatic retry. This PowerShell equivalent keeps the raw response in memory and prints only sanitized evidence:

```powershell
$fixture = 'C:\tmp\reto-koa-compreface-spike\synthetic-face.png'
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$raw = @(
  curl.exe --silent --show-error --max-time 60 --request POST `
  'http://127.0.0.1:18000/api/v1/verification/verify?limit=1&status=true' `
  --header "x-api-key: $env:COMPREFACE_API_KEY" `
  --form "source_image=@$fixture;type=image/png" `
  --form "target_image=@$fixture;type=image/png" `
  --write-out "`n%{http_code}"
)
$watch.Stop()

$httpStatus = $raw[-1]
$payload = ($raw[0..($raw.Count - 2)] -join "`n") | ConvertFrom-Json
[pscustomobject]@{
  http_status = $httpStatus
  latency_ms = $watch.ElapsedMilliseconds
  result_count = @($payload.result).Count
  match_count = @($payload.result[0].face_matches).Count
  similarity = $payload.result[0].face_matches[0].similarity
}
```

Observed result:

- HTTP status: `200`
- End-to-end latency: **3,094 ms**
- Result count: `1`
- Face-match count: `1`
- Similarity: `1.0`
- Source execution: detector `154 ms`, calculator `52 ms`
- Target execution: detector `160 ms`, calculator `45 ms`

Sanitized response shape:

```json
{
  "result": [
    {
      "source_image_face": {
        "box": {},
        "execution_time": {}
      },
      "face_matches": [
        {
          "box": {},
          "execution_time": {},
          "similarity": 1.0
        }
      ],
      "plugins_versions": {
        "detector": "...",
        "calculator": "..."
      }
    }
  ]
}
```

No image bytes, embeddings, account credentials, or API-key value were recorded.

## Request-window resources

`docker stats` streamed from before the request until its response was captured. The monitoring window contained 232 samples per container.

The monitor command was run in a separate terminal and stopped immediately after the response:

```powershell
docker stats --format '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}'
```

| Container | Baseline memory | Peak memory | Peak CPU |
| --- | ---: | ---: | ---: |
| `compreface-postgres-db` | 50.03 MiB | 50.55 MiB | 1.02% |
| `compreface-api` | 603.0 MiB | 718.2 MiB | 353.10% |
| `compreface-admin` | 547.2 MiB | 547.4 MiB | 0.30% |
| `compreface-ui` | 8.91 MiB | 9.01 MiB | 1.65% |
| `compreface-core` | 3,494.91 MiB | 3,536.90 MiB | 129.69% |

Stack baseline was about **4.59 GiB** and observed peak was **4.75 GiB**. CPU values above 100% represent multi-core use.

## Shutdown evidence

The stack was stopped with a bounded 60-second Compose timeout:

```powershell
docker compose `
  -f C:\tmp\reto-koa-compreface-spike\docker-compose.spike.yml `
  --env-file C:\tmp\reto-koa-compreface-spike\.env `
  stop --timeout 60
```

Final states:

| Container | Exit | OOMKilled |
| --- | ---: | --- |
| PostgreSQL | 0 | false |
| API | 137 | false |
| Admin | 137 | false |
| UI | 0 | false |
| Core | 0 | false |

API/admin also exited 137 after an earlier default-timeout stop. Because `OOMKilled=false` and both Java services exceed even the 60-second stop window, the likely cause is PID 1/signal-forwarding or shutdown-hook behavior in the official images, not memory exhaustion. Do not claim graceful shutdown.

The named PostgreSQL volume and all five official images were retained.

## Integration contract

This section reflects the current repository contract; the measurements and
reproduction steps above remain the historical spike evidence.

- Expose only the project gateway/Nginx as a public runtime port, using a configurable mapping such as `${APP_PORT}:80`.
- Keep CompreFace admin, API, core, and PostgreSQL un-published on an internal Docker network. FastAPI uses that internal network through `HttpxCompreFaceAdapter`.
- The final scaffold retains `127.0.0.1:18000` only as an approved, loopback-only `setup` profile exception for initial UI provisioning. The default profile neither starts nor publishes the setup UI.
- Keep API liveness and core health distinct from aggregate CompreFace
  readiness; add a separate bounded readiness contract before claiming the
  complete biometric dependency is ready.
- Preserve the adapter's bounded connect, read, write, pool, and total-deadline
  timeouts, and tune them only from measured evidence.
- Do not automatically retry biometric POSTs. The adapter returns typed
  unconfigured, unavailable, authentication, and invalid-response outcomes;
  Angular preserves the captured state and offers an explicit retry only for
  retryable failures.
- Log only correlation ID, dependency latency, HTTP status, and normalized outcome. Never log images, API keys, embeddings, or raw CompreFace responses.
- Preserve the root stack's bounded `restart: "on-failure:3"` policy instead
  of the release's unbounded `restart: always`.

## Models and licensing

The release's [custom-build matrix](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/custom-builds/README.md) identifies **FaceNet as the default**: MTCNN detection plus `FaceNet 20180402-114759` recognition on CPU with AVX.

Official optional InsightFace variants in the release are:

- `1.2.0-mobilenet` and `1.2.0-mobilenet-gpu`
- `1.2.0-arcface-r100` and `1.2.0-arcface-r100-gpu`

CompreFace declares [Apache-2.0](https://github.com/exadel-inc/CompreFace/blob/v1.2.0/LICENSE). The release bundle does not provide a complete downstream licensing determination for every pretrained model and training dataset; review those terms before commercial or production use.

---
name: reto-koa-compose-delivery
description: Build, operate, smoke-test, troubleshoot, or security-review the repository Docker Compose delivery stack. Trigger for compose.yaml, included CompreFace services, Nginx gateway routing, ports, profiles, health checks, container users, secrets, readiness, logs, startup, shutdown, or local delivery validation.
---

# Reto KOA Compose Delivery

## Preserve the topology

- Treat root `compose.yaml` as the entrypoint; it includes `infra/compreface/compose.yaml`.
- Publish only the web gateway on `${APP_PORT:-8080}`.
- Keep FastAPI and default CompreFace services internal. Keep the setup UI opt-in and loopback-only.
- Preserve Nginx as the public `/api/` boundary; do not expose FastAPI docs or vendor APIs accidentally.
- The API image is verified non-root. The web image currently uses standard Nginx and must not be described as non-root until migrated and verified.
- Keep secrets in uncommitted runtime environment values and never print them.

## Distinguish health from readiness

- Treat `GET /api/v1/health` as API liveness only.
- Do not infer aggregate readiness from the CompreFace login page.
- Require bounded core health plus API/admin startup evidence before claiming biometric readiness.
- Keep startup and client timeouts bounded; never add unbounded restart or retry loops.

## Run safely

From the repository root, copy `.env.example` to `.env` and set a unique,
non-default `COMPREFACE_POSTGRES_PASSWORD`. A missing or blank
`COMPREFACE_API_KEY` permits Compose rendering, first-time provisioning,
teardown, and API liveness, but verification remains unavailable and returns
`compreface_unconfigured` until the generated key is configured.

```powershell
docker compose config --quiet

# First-time provisioning only.
docker compose --profile setup up -d --wait --wait-timeout 180 compreface-fe
# In the loopback-only UI, create the first account, an application, and a
# VERIFICATION service; then save its generated API key in .env.
docker compose --profile setup stop compreface-fe

docker compose up -d --build --wait --wait-timeout 180

# Allowlisted state/health evidence only.
docker compose ps --format "table {{.Service}}\t{{.State}}\t{{.Health}}\t{{.Publishers}}"

# Bounded API liveness through the manually started public gateway.
$webBinding = @(docker compose port web 80)
if ($LASTEXITCODE -ne 0 -or $webBinding.Count -ne 1) {
  throw 'Could not resolve the published web port.'
}
if ($webBinding[0] -notmatch ':(?<port>\d+)$') {
  throw "Unexpected published web binding: $($webBinding[0])"
}
$gatewayPort = $Matches['port']
curl.exe --max-time 5 --fail --silent --show-error `
  "http://127.0.0.1:$gatewayPort/api/v1/health"
if ($LASTEXITCODE -ne 0) {
  throw 'Gateway liveness check failed.'
}
```

Do not invoke gateway verifier mode while manually started `api` or `web`
services are active; its preflight deliberately refuses that state. As an
alternative from a stopped stack, it can own the bounded build, start, smoke,
and cleanup lifecycle:

```powershell
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode gateway
```

For direct teardown, preserve the PostgreSQL volume by default:

```powershell
docker compose --profile setup down --timeout 60 --remove-orphans
```

- `docker compose --profile setup down --timeout 60 --volumes --remove-orphans`
  is a destructive reset. It deletes CompreFace accounts, applications,
  services, and keys; never run it unless a full reprovision is intentional.
- Do not print raw Docker or vendor logs by default.
- If logs are essential, allowlist the required startup/error markers and redact secrets, payloads, images, embeddings, and vendor bodies before any text reaches the transcript. Do not output unfiltered logs.
- Use `docker compose down` without `--volumes` only when container/network removal is intentional.
- Never delete `postgres-data`, run `down --volumes`, prune images, or remove unrelated containers by default.
- Inspect allowlisted `State.OOMKilled` evidence before attributing vendor exit code 137 to memory pressure.

## Report evidence

Record the command, timeout, service state, health state, and public smoke status. Leave ambiguous command failures unclassified; distinguish proven daemon, port, memory, and host-policy preflight failures from application evidence.

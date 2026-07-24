# Repository operating contract

## Route work by boundary

| Area | Owner and local guidance |
| --- | --- |
| `apps/web` | Angular capture and verification UI. Read `apps/web/AGENTS.md`. |
| `apps/api` | FastAPI HTTP and future verification use cases. Read `apps/api/AGENTS.md`. |
| `compose.yaml`, `infra/compreface`, `apps/*/Dockerfile`, `apps/web/nginx.conf` | Local delivery and private service topology. |
| `docs` | Verified decisions, limitations, runbooks, and evidence. Keep claims synchronized with behavior. |

Do not cross these boundaries for convenience. Angular owns transient UI/capture state. FastAPI owns server validation and verification orchestration. CompreFace and OpenCV belong behind backend adapters when a use case requires them.

## Runtime and package managers

- Use Node `22.22.3` and npm `10.9.8`. On Windows, run `npm.cmd` and `npx.cmd`; do not change persistent PowerShell execution policy. Use only the verifier launcher's documented process-scoped override.
- Use uv-managed Python 3.12. Keep `apps/api/pyproject.toml` and `apps/api/uv.lock` synchronized. Do not use global Python for application commands.
- Keep `apps/web/package-lock.json` synchronized with `apps/web/package.json`.
- Verification must not mutate host dependency environments. A requested Docker build may restore dependencies inside image layers and may use network/cache.

## Security and delivery invariants

- Never log, commit, persist, or expose raw biometric images, embeddings, API keys, credentials, multipart bodies, or raw CompreFace payloads.
- Browser face and quality checks are capture guidance, not liveness or identity verification.
- Bound external calls and do not retry biometric POSTs automatically.
- Publish only the Nginx web gateway. Keep FastAPI and CompreFace internal; the setup UI remains opt-in and loopback-only.
- The project API image runs non-root. The web image currently uses the standard Nginx image and must not be described as non-root until it is explicitly migrated and verified. Document vendor-image exceptions honestly.
- Treat `GET /api/v1/health` as API liveness, not aggregate CompreFace readiness.
- Do not delete Compose volumes, prune images, or remove unrelated containers by default.

## Verification and documentation

- From the repository root, run the narrowest relevant mode through `.agents/skills/reto-koa-verify-change/scripts/verify.cmd`.
- Keep normal web/API tests deterministic and Docker-independent. Run gateway or CompreFace smoke checks only when explicitly relevant.
- Classify only proven preflight or toolchain failures as environment blockers. Leave arbitrary command failures unclassified until diagnostics establish their cause.
- Update `README.md` or `docs/` when public behavior, prerequisites, exposure, health semantics, privacy, or operational steps change.
- Use Conventional Commits. Never add AI attribution or `Co-Authored-By`.

## Project-local skills

Codex discovers repository skills from `.agents/skills`. Use `.atl/skill-registry.md` as an ignored cache; each `SKILL.md` remains authoritative.

| Work | Skill |
| --- | --- |
| Angular UI | `reto-koa-angular-frontend` |
| FastAPI | `reto-koa-fastapi-backend` |
| OpenCV/CompreFace/privacy | `reto-koa-biometric-verification` |
| Browser camera validation | `reto-koa-camera-e2e` |
| Compose/Nginx delivery | `reto-koa-compose-delivery` |
| Scoped verification | `reto-koa-verify-change` |

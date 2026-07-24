---
name: reto-koa-verify-change
description: Verify repository changes with deterministic Windows commands. Trigger after implementation or before review when web, API, gateway, or full validation is requested; use scripts/verify.cmd with the narrowest explicit mode and keep heavyweight Docker verification opt-in.
---

# Reto KOA Verify Change

## Run from the repository root

Use the CMD launcher, not direct `.ps1` invocation:

```powershell
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode web
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode api
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode gateway
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode full
```

The launcher starts a child Windows PowerShell process with `-ExecutionPolicy Bypass`. This override is process-scoped: it does not change CurrentUser, LocalMachine, or policy registry settings. The tradeoff is that policy does not protect that child process, so review the repository script first and follow stricter organizational policy when present.

The verifier refuses to run outside the repository root and requires an explicit `-Mode`.

## Select the boundary

- `web`: verify pinned Node/npm, existing host dependencies, Vitest, and the production build. Add `-Prettier` only when requested.
- `api`: verify pinned uv/Python, then run Ruff, strict mypy, and pytest with `--frozen --no-sync`.
- `gateway`: verify uv/Python, Docker, Compose, and environment prerequisites; refuse an already-running API/web; build/start/smoke/stop only services owned by this invocation.
- `full`: run `web`, `api`, then opt-in heavyweight `gateway`.

Override separate bounded lifecycle parameters only when evidence requires it:

```powershell
.\.agents\skills\reto-koa-verify-change\scripts\verify.cmd -Mode gateway `
  -GatewayStartupTimeoutSeconds 90 -GatewayCleanupTimeoutSeconds 45
```

## Understand safety and failures

- The verifier never mutates host dependency environments. Docker builds may restore dependencies inside image layers and may use network/cache.
- Cleanup never uses `down`, volume deletion, or pruning.
- Gateway cleanup stops only services newly observed after this invocation. Cleanup failure is final, reports remaining service state, and does not overwrite a primary failure code.
- Proven root, toolchain, dependency, Docker-daemon, and active-service preflight failures are `[ENVIRONMENT]`.
- Arbitrary test/build/Compose/start/smoke/stop failures are `[UNCLASSIFIED]`; preserve their diagnostics and exit code until evidence establishes cause.

## Test the verifier

The deterministic behavior suite creates a temporary fixture and fake `npm.cmd`, `uv`, and `docker` executables. It does not use Docker or install dependencies:

```powershell
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass `
  -File .\.agents\skills\reto-koa-verify-change\scripts\test-verify.ps1
```

The test command uses the same process-scoped policy tradeoff and does not change persistent execution policy.

---
name: reto-koa-angular-frontend
description: Build, refactor, test, or review the Angular 22 verification UI in apps/web. Trigger for standalone components, signals, OnPush, verification flow state, camera or MediaPipe behavior, KOA styling, Spanish UI copy, accessibility, responsive behavior, or web build and Vitest work in this repository.
---

# Reto KOA Angular Frontend

Treat `apps/web/AGENTS.md` as authoritative for persistent Angular, camera, UI, and validation constraints.

## Execute the change

1. Read `apps/web/AGENTS.md`, `apps/web/angular.json`, and the affected feature files.
2. Use Angular CLI MCP first:
   - Call `list_projects`.
   - Call `get_best_practices` with the `apps/web` workspace path.
   - On the known `Unexpected response type` failure, use `https://angular.dev/style-guide` and preserve repository conventions.
3. Trace the affected behavior through component, `VerificationFlowFacade`, reducer, and camera controller or adapter before editing.
4. Keep transition decisions in the existing reducer/facade boundary; add a new abstraction only when the traced behavior needs one.
5. Use Angular CLI MCP targets or schematics when available. Never invent `lint` or `e2e` targets.

## Audit camera changes

For camera or MediaPipe work, explicitly verify:

- local model/WASM resolution and no new network runtime;
- cancellation of stale generations and late async completions;
- release of tracks, timers, animation frames, detectors, video bindings, and object URLs;
- deterministic doubles for permission, media, canvas, timers, and detector behavior;
- wording that keeps capture guidance distinct from liveness or identity proof.

## Review the experience

Exercise the changed path at mobile and desktop widths. Check guarded step order, Spanish copy, focus movement/return, stable live announcements, keyboard recovery, and visible KOA states. Keep these checks focused on the modified flow rather than redesigning unrelated UI.

## Verify

Colocate or update Vitest coverage for the behavior and cleanup path. Run from `apps/web`:

```powershell
npm.cmd run test:ci
npm.cmd run build
```

Report a command failure as unclassified until diagnostics prove whether the cause is environment or product behavior.

## Provenance

Adapt this workflow from the official Angular [`angular-developer`](https://skills.sh/angular/skills/angular-developer) skill (MIT), AnalogJS [`angular-testing`](https://skills.sh/analogjs/angular-skills/angular-testing) (MIT), and the [Angular style guide](https://angular.dev/style-guide). Repository guidance takes precedence.

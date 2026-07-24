# Angular web rules

These rules refine the root contract for `apps/web`.

## Architecture

- Keep Angular 22 code feature-first under `src/app/verification`.
- Use standalone components, external TypeScript/HTML/SCSS files, `ChangeDetectionStrategy.OnPush`, `inject()`, signals, and computed state.
- Keep templates declarative. Move reusable browser behavior and non-trivial calculations to focused controllers, adapters, or pure functions.
- Keep transition legality in the reducer and transition ownership in `VerificationFlowFacade`. Leaf components emit user facts; they do not advance guarded steps directly.
- Keep tests colocated as `*.spec.ts` and use Vitest through the configured Angular test target.

## Camera and MediaPipe

- Load MediaPipe WASM and the BlazeFace model only from local assets.
- Treat face, light, and sharpness checks as capture guidance, never liveness or identity proof.
- Preserve generation-based cancellation. On retry, retake, navigation, and destruction, stop media tracks, cancel timers/animation frames, close detectors, detach video, revoke object URLs, and ignore late async completions.
- Keep captured JPEG blobs bounded and in memory until an approved backend contract changes the boundary.

## Experience

- Reuse KOA tokens from `src/styles.scss`; do not introduce a second visual language.
- Extend the Spanish UI with clear, neutral copy.
- Preserve semantic controls, visible focus, keyboard operation, focus return, stable live announcements, reduced motion, and usable error recovery.
- Verify mobile and desktop layouts without horizontal overflow or unreachable capture actions.

## Tooling and validation

- Use Angular CLI MCP first: `list_projects`, then `get_best_practices`. If the known `Unexpected response type` occurs, fall back to `https://angular.dev/style-guide`.
- The workspace defines only `build`, `serve`, and `test`. Do not claim a lint or E2E target exists.
- Run from `apps/web`:

```powershell
npm.cmd run test:ci
npm.cmd run build
```

---
name: reto-koa-camera-e2e
description: Add, run, or debug real-browser validation for the Angular camera verification flow. Trigger only for E2E harness work or manual browser validation involving camera media, permissions, secure-context policy, capture steps, focus, modals, responsive flow, or teardown; do not trigger for ordinary unit tests.
---

# Reto KOA Camera E2E

## Confirm the harness

1. Read `apps/web/angular.json`, `apps/web/package.json`, `apps/web/AGENTS.md`, and the affected camera flow.
2. Confirm whether a reviewed E2E harness exists. The repository currently has no `e2e` target or Playwright dependency.
3. Do not claim E2E coverage or run an invented command. Add a small reviewed harness, configuration, scripts, and deterministic fixtures before treating E2E as available.

## Control camera input deterministically

- Prefer a synthetic video file or browser fake-media device over a physical webcam.
- Keep fixtures free of real biometric data and document their source.
- Any run that produces screenshots, video, traces, or snapshots MUST use synthetic/non-person media.
- When physical-camera validation is unavoidable, disable screenshot/video/trace capture or mask the entire camera region before any artifact is written. Never retain biometric media.
- Grant camera permission before the allowed scenario, deny it for the blocked scenario, and reset permissions between tests.
- Cover initial prompt, granted, denied, permission reset, missing media device, and native request timeout behavior.
- Run under a secure context. Treat `localhost` as the development exception; require HTTPS for non-loopback origins.
- Record browser, headless/headed mode, fake-media flags, and platform constraints without recording camera content.

## Assert the user flow

- Verify the guarded step order, capture, retake, retry, document selection, and comparison-pending boundary.
- Verify focus after permission changes, step transitions, rejection dialogs, retry, and modal close.
- Verify live announcements are stable and not emitted on every analyzed frame.
- Exercise mobile and desktop viewports and check for clipped camera content, off-screen actions, and horizontal overflow.
- Assert that navigation and teardown stop media tracks, cancel analysis work, close detectors, detach video, and revoke object URLs.

## Diagnose honestly

- Separate browser-policy and environment blockers from product regressions.
- Classify missing codecs, unavailable fake media, permission policy, autoplay policy, device access, secure-context failure, and CI display limits as environment evidence.
- Leave unexpected runner/browser command failures unclassified until evidence establishes the cause.
- Preserve only sanitized console and non-camera-region artifacts.

## Provenance

Narrowly adapt deterministic isolation, teardown, and failure-diagnosis practices from [`playwright-best-practices`](https://skills.sh/currents-dev/playwright-best-practices-skill/playwright-best-practices) (MIT). Repository constraints override generic E2E setup advice.

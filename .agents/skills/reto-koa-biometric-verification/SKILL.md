---
name: reto-koa-biometric-verification
description: Design, implement, test, or security-review the server-side biometric verification boundary. Trigger for OpenCV image acceptance, CompreFace verification, similarity thresholds, face-count rules, dependency degradation, biometric fixtures, privacy, retention, consent, or sensitive observability in this repository.
---

# Reto KOA Biometric Verification

## Verify the actual boundary

1. Read `docs/compreface-spike.md`, `infra/compreface/compose.yaml`, `apps/api/app/main.py`, and the affected web capture code.
2. State the current truth before changing it:
   - Browser MediaPipe, lighting, and sharpness checks are capture guidance.
   - They are not liveness detection or identity verification.
   - FastAPI integrates with CompreFace through `HttpxCompreFaceAdapter`.
   - A missing or blank `COMPREFACE_API_KEY` yields the typed
     `compreface_unconfigured` outcome only when verification is attempted.
3. Define acceptance outcomes and privacy behavior before adding vendor code.

## Validate images on the server

- Enforce request and per-file byte limits before decoding.
- Accept only an explicit media-type allowlist and reject malformed or ambiguous multipart input.
- Decode with OpenCV into a bounded matrix; reject failed decodes, empty images, dangerous dimensions, unsupported channels, and decompression bombs.
- Normalize orientation and color representation deliberately.
- Apply measurable quality checks such as brightness and sharpness on the decoded server image. Keep values configurable and calibrate them on representative devices and lighting.
- Require exactly one usable face in each image before matching. Return typed outcomes for zero faces, multiple faces, low quality, invalid input, and technical failure.
- Do not trust browser-reported dimensions, face boxes, quality scores, or MIME names.

## Isolate CompreFace

- Define a small verification port in the application layer and keep CompreFace HTTP details in an outbound adapter.
- Send bounded requests with explicit connect and read timeouts.
- Do not retry biometric POSTs blindly; duplicate inference is not known to be idempotent.
- Map timeout, unhealthy service, malformed response, and unavailable dependency to a degraded result that preserves the user's captured state and permits an explicit retry.
- Keep the similarity threshold configurable. Calibrate and document false-accept and false-reject tradeoffs with a representative, consented evaluation set; never select a threshold from a single happy-path sample.
- Treat the vendor payload as untrusted input and expose only normalized fields required by the use case.

## Enforce privacy and observability

- Never log, persist, snapshot, or emit raw images, embeddings, keys, credentials, multipart bodies, or raw CompreFace payloads.
- Log only correlation ID, bounded timing, dependency HTTP status, validation category, and normalized outcome.
- Keep `COMPREFACE_API_KEY` in backend runtime configuration; never send it to Angular.
- Make consent, purpose, retention duration, deletion, operator access, and incident handling explicit before enabling persistence or production use.
- Default to in-memory processing and immediate disposal when no approved retention requirement exists.

## Test deterministically

- Use small synthetic, non-real-person fixtures with documented licenses or project-generated geometry.
- Cover invalid bytes, wrong media type, oversized payload, extreme dimensions, zero/one/multiple faces, dark, overexposed, blurred, threshold boundaries, timeout, dependency failure, and malformed vendor responses.
- Stub the verification port in normal API tests.
- Keep any real CompreFace smoke explicit, sanitized, bounded, and Docker-dependent.

## Provenance

Narrowly adapt image-validation concepts from [`computer-vision-opencv`](https://skills.sh/mindrally/skills/computer-vision-opencv) (Apache-2.0) and sensitive-data review ideas from [`owasp-security-check`](https://skills.sh/sergiodxa/agent-skills/owasp-security-check) (MIT). The CompreFace rules come from this repository's spike, Compose topology, and current code.

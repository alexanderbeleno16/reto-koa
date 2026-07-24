# KOA Verify — Google Stitch design reference

This folder preserves the latest standardized Stitch direction as visual
evidence. It is a design reference, not generated production UI.

## Stitch source

- Project: `6497452429607295751` — **KOA Identity Verification Challenge**
- Visibility: private
- Design system: `3782387323732303343` — **KOA Identity System**, version `2`
- Overview sheets:
  - `desktop-flow.png`
  - `mobile-flow.png`
- Full-resolution captures: `screens/*.png` (downloaded from the standardized
  Stitch screens with the screenshot URL `=s0` option)

## Visual thesis

A trustworthy, human financial-verification flow: pale mint canvas, restrained
white working surfaces, deep navy hierarchy, bright mint interaction states,
and electric blue used sparingly for supporting emphasis.

## Approved brand tokens

| Token | Value | Intended use |
|---|---|---|
| Primary mint | `#2AE0A1` | Active states, guidance, positive status |
| Deep navy | `#050059` | Headlines, primary buttons, strong icons |
| Electric blue | `#0060E8` | Secondary emphasis and links |
| Pale mint | `#EFFFF7` | Page background |
| White | `#FFFFFF` | Primary surfaces and modals |
| Supporting slate | `#313D67` | Body copy and supporting labels |
| Warning | `#FFB400` | Inconclusive and quality-warning states only |
| Error | `#D92D20` | No-match and rejection states only |
| Headline type | Montserrat | Bold product hierarchy |
| Body/label type | Sora | Utility copy and controls |
| Base radius | 8px | Controls and surfaces; larger only for modal/shell grouping |

## Standardized screen manifest

### Desktop

| Flow state | Stitch screen ID | File |
|---|---|---|
| Camera permission | `53f16feb6b43498a8fbcbe44758e0d94` | `screens/permission.png` |
| Selfie guidance | `50a78abfb00e45abb4934dbd7f9da8b2` | `screens/selfie-guidance.png` |
| Document type | `a51705ab63904fe685433222881c7f32` | `screens/document-type.png` |
| Document capture | `c5ed3ed967e448cc822610f5536ae304` | `screens/document-capture.png` |
| Match result | `9d32ea2c1a41440c9c0fb7e3b94d0ba5` | `screens/result-match.png` |
| No-match result | `f527ea340db646ceafd0886aac6bc13a` | `screens/result-no-match.png` |
| Inconclusive result | `f76c1d2ebb1d446a9e89baca15829786` | `screens/result-inconclusive.png` |
| Photo-quality rejection | `99e7d0e0b2d24dd3a80495c7349c6198` | `screens/photo-quality-rejection.png` |

### Mobile

| Flow state | Stitch screen ID | File |
|---|---|---|
| Camera permission | `33a454b1e49949898b1bb62c7bc68606` | `screens/permission-mobile.png` |
| Selfie guidance | `d638c1e4fbfb4baf9e466b17eb0d8bf2` | `screens/selfie-guidance-mobile.png` |
| Document type | `660d539bca0c4fd682c5baf2f72d5881` | `screens/document-type-mobile.png` |
| Document capture | `a4bc21933adb434bb7664fa4351a9723` | `screens/document-capture-mobile.png` |
| Match result | `9bc126a286e94e6cb8f420910c9c7ad7` | `screens/result-match-mobile.png` |

## Visual audit ledger

The status below reflects direct inspection of every standardized capture in
this manifest. A standardized Stitch title does not imply that all visual
mismatches are resolved.

| ID | Status | Evidence in standardized captures | Implementation consequence |
|---|---|---|---|
| `ST-B01` | **OPEN** | Mobile progress still changes labels and treatment by state: permission and result show all labels, selfie shows only “Selfie”, document type only “Type”, and document capture only “Photo”. | Implement one compact horizontal four-step component with a single label and state model. |
| `ST-B02` | **OPEN** | Header branding still alternates among no symbol, outlined shield/check variants, mint-square marks, a dash-like mark, and a very small wordmark. `Privacy & Help` icon treatment also varies. | Freeze one responsive KOA Verify wordmark and one privacy/help action treatment. |
| `ST-B03` | **VERIFIED FIXED** | Desktop document type now reports **Step 2 of 4**, marks Selfie complete, and keeps only Document type active. | Preserve this corrected state model in implementation. |
| `ST-B04` | **OPEN** | Desktop match, no-match, and inconclusive results still change card composition, information grouping, disclaimer placement, and actions. | Build one result template with state-driven icon, message, score, and actions. |
| `ST-B05` | **VERIFIED FIXED** | The standardized mobile selfie capture control is fully visible and no longer intersects another navigation element. | Retain bottom safe-area spacing and verify it on short mobile viewports. |
| `ST-B06` | **OPEN** | Stitch still uses “Identity card / Employee ID / Driver’s license”; the challenge contract is cédula, carné, and licencia de conducción. | Preserve the exact domain types and approve locale-specific labels before release. |
| `ST-B07` | **OPEN — PARTIALLY IMPROVED** | The quality rejection now has modal chrome and a dim overlay, but the current camera/capture surface is not visibly preserved behind it. | Render the rejection modal over the actual blurred or dimmed capture context. |
| `ST-B08` | **NEW — OPEN** | In mobile document capture, the active “Photo” step label is vertically clipped by the content section below the stepper. | Reserve the stepper’s full intrinsic height and prevent the next section from overlapping it. |

### Acceptable Stitch artifacts

| ID | Artifact | Assessment |
|---|---|---|
| `ST-A01` | Camera, face, and document images are generated placeholders. | Acceptable for composition only. Production must render the live camera stream and the user's captured images. |
| `ST-A02` | The mobile selfie placeholder contains embedded text from a photographed device screen. | Do not reuse the bitmap; the real video element and UI overlays replace it. |
| `ST-A03` | Desktop result captures have different source heights and may require scrolling. | Acceptable if the implementation uses intrinsic content height and never clips actions. |
| `ST-A04` | Warning yellow and error red depart from the mint/navy core palette. | Intentional semantic colors and approved only for inconclusive/error states. |
| `ST-A05` | Stitch introduces nearby neutral surfaces such as lavender-white and blue-gray. | Acceptable as generation noise; implementation should normalize them to the approved token scale. |
| `ST-A06` | Desktop and mobile permission dialogs fit inside the viewport with clear margins. | The composition is sound; normalize their background treatment, primary button color, and shared modal primitive. |

## Implementation guardrails

- Treat screenshots as layout evidence, never as code or production imagery.
- Use one shell, one stepper model, one modal primitive, and one result template.
- Keep camera/document frames fluid; avoid copying Stitch's fixed pixel sizes.
- Validate narrow mobile, large mobile, tablet, laptop, and wide desktop widths.
- Prevent horizontal overflow, clipped focus rings, and overlap with mobile safe
  areas.

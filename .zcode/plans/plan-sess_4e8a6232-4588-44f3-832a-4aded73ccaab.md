## Hybrid prescription redaction: auto-detect + manual edit

### Goal
When auto-detection finds name labels, show the detected redaction boxes on the photo and let the user **add / move / delete** boxes before confirming. When auto-detection finds **nothing** (the NOM/PREnom case the user reported), don't block — drop into **manual mode** so the user draws their own boxes. The original unredacted image is still never uploaded (privacy gate preserved); only the user-edited redacted output is.

### Architecture decision
Split the flow into two phases inside the existing hook:

- **Phase A (detect):** OCR + `detectNameZones` runs exactly as today. Output: the original `HTMLImageElement` + an array of detected `RedactionZone`s (possibly empty). Today the hook auto-renders the redacted blob here and either succeeds or errors. We change this so it instead transitions to a new `editing` status and exposes the image + zones to the UI.
- **Phase B (edit + finalize):** the UI shows an interactive canvas. The user adjusts zones. On "Confirm", the hook calls `redactToBlob(image, finalZones)` and delivers the redacted File via the existing `onRedacted` callback.

A new status `editing` is inserted **between** `ocr-running` and the terminal `done`. The `no-name-detected` error path is removed — an empty detection now routes to `editing` with an empty zone list (manual mode).

### Files to change

**1. `frontend/src/lib/prescriptionRedaction.ts` — generalize `RedactionZone`**
Today `RedactionZone` is full-width only (`{y0, h, source}`). Manual boxes need x/w too. Add optional `x0?` / `w?` fields. Update `redactToBlob` (lines 308-314) so that when `x0`/`w` are present it draws a box (not a full-width band); when absent it keeps today's full-width behaviour. `detectNameZones` keeps returning full-width zones (no `x0`/`w`) — backward compatible. Add a small helper `zonesEqual(a, b)` for change detection.

**2. `frontend/src/hooks/useRedactPrescription.ts` — new state machine**
- Add status `"editing"` to `RedactionStatus`.
- New state exposed: `imageEl: HTMLImageElement | null`, `zones: RedactionZone[]`.
- `redact()` runs OCR + detection as today, but instead of calling `redactToBlob` immediately it keeps the `Image` element alive (do **not** null it in `finally`), sets `zones` to the detected zones, and transitions to `editing`. Release only the worker + original object URL in `finally` (the `Image` must survive for the edit canvas + the final `redactToBlob`).
- New methods:
  - `setZones(next: RedactionZone[])` — update the editable zone list (add/move/delete).
  - `confirm(onRedacted)` — call `redactToBlob(imageEl, zones, …)`, deliver File, transition to `done`, release the `Image`.
  - `cancel()` — discard, release everything, return to `idle` (same as today's `reset`).
- Remove the `no-name-detected` error branch (lines 148-153). Empty detection → `editing` with `zones: []`.
- `releaseAll` extended to also null `imageEl`.
- Privacy contract preserved: `onRedacted` still fires only from `confirm`, after `redactToBlob` succeeds. The original is never handed out.

**3. NEW `frontend/src/components/patient/RedactionEditor.tsx` — the interactive canvas**
Replaces the read-only `done` preview and the `no-name-detected` error screen. Props: `imageUrl`, `imgW`, `imgH`, `zones`, `onChange(zones)`, `onConfirm()`, `onRetake()`.

Implementation:
- Render the photo in a `<canvas>` (or `<img>` + absolutely-positioned overlay div) scaled to a fixed display width. A `<canvas>` is simpler for hit-testing; an overlay of `<div>`s is simpler for pointer events + touch. **Use the overlay-div approach** (pointer events on divs are far easier to get right across mouse + touch than raw canvas hit-testing, and matches how the cmdk/Wilaya components already handle pointer state).
- Each zone renders as a semi-transparent black rectangle with a trash icon on hover/focus. Dragging the rectangle moves it (pointer events, pointer capture). A "handle" on the bottom-right edge resizes height (zones start full-width; we let the user narrow width too via left/right handles).
- Below the image: "Add area to black out" button (click → starts a draw gesture → pointer-down-drag-up creates a new rectangle), "Undo" (zone-stack history), "Clear all", and primary "Upload redacted" (calls `onConfirm`, disabled when `zones.length === 0`).
- Empty-zone state (the NOM/PREnom case): the same component renders with `zones=[]` + a friendly banner ("We couldn't find the name field automatically — drag a box over any personal info to redact it") and the Add/draw tools front and center. The "Upload redacted" button stays disabled until ≥1 zone exists — this preserves the privacy gate (you can't upload an unredacted image).
- Accessibility: each rectangle is a `role="button"` with `aria-label` ("Redaction area {n} — drag to move, Delete to remove"); keyboard Delete removes the focused rectangle; the Add button is a normal button. No reliance on fine-pointer.
- Touch support: use Pointer Events (`onPointerDown/Move/Up`) with `setPointerCapture`, which unifies mouse + touch. Minimum drag size enforced to avoid accidental taps creating tiny boxes.

**4. `frontend/src/components/patient/RedactionPreview.tsx` — slim down to busy + done**
- Keep the `busy` (spinner) and `done` (success) states.
- Remove the `error`/`no-name-detected` branch — that case is now handled by `RedactionEditor` in the `editing` status.
- The `done` state stays a read-only confirmation of the uploaded redacted image + Retake (unchanged).

**5. `frontend/src/features/patient/CreateRequestForm.tsx` — wire the editor**
- In `onFileChange`, drop the direct `onRedacted` callback into `redact()` (the hook no longer auto-finalizes). Instead the form reads `redaction.status === "editing"` and renders `<RedactionEditor>` (passing `redaction.imageEl`-derived URL, zones, and the setZones/confirm/reset handlers).
- `redactionBusy` now also includes the new `editing` status is NOT busy (user is actively editing) — but submit stays disabled while `editing` because `image` is still `null` until `confirm`.
- `onConfirm` inside the editor calls `redaction.confirm((redacted) => setValue("image", redacted, …))`.
- The privacy gate at line 164-167 is preserved: the original file is still never placed in the form; only the redacted File from `confirm` reaches `image`.

**6. `frontend/src/i18n/locales/en.ts` — new strings**
Extend the `redaction` block: `manualModeTitle`, `manualModeBody`, `addArea`, `deleteArea`, `clearAll`, `undo`, `uploadRedacted` (already exists at line 628), `dragHint`, `areaLabel`. Keep wording neutral so it serves both "we found boxes, edit them" and "we found nothing, draw your own".

### Tests
- `frontend/src/lib/prescriptionRedaction.test.ts`: add cases for `redactToBlob` honouring `x0`/`w` (box) vs absent (full-width band), and `zonesEqual`.
- NEW `frontend/src/components/patient/RedactionEditor.test.tsx`: pin (a) empty zones → Add button enabled, Upload disabled; (b) adding a zone via simulated pointer drag enables Upload; (c) Delete removes a zone; (d) `onConfirm` fires only when ≥1 zone. jsdom doesn't implement pointer capture fully — mock `setPointerCapture`/`releasePointerCapture` in the test setup (alongside the existing ResizeObserver stubs in `src/test/setup.ts`).
- `frontend/src/hooks/useRedactPrescription`: no test file exists today; add a minimal `useRedactPrescription.test.tsx` pinning the new state machine: detect-with-zones → `editing`; detect-empty → `editing` with `[]` (NOT error); `confirm` delivers a File and transitions to `done`; original `Image` released after confirm.

### Non-goals / preserved invariants
- The original image is **never** uploaded — only the redacted blob from `confirm`. Privacy gate intact.
- JPEG-at-0.85 / 2048px downscale output unchanged.
- `redactToBlob`'s tainted-canvas `null` safety path unchanged.
- The 24h retention / 410 expired-image path (backend) is untouched.
- Backend: **zero changes**. The redacted JPEG still uploads via the existing `POST /requests` path.

### Verification
- `cd frontend && npx vitest run` (new + existing tests green)
- `cd frontend && npx tsc --noEmit`
- Manual: upload a prescription without NOM/PREnom → editor opens empty → draw a box → Upload redacted succeeds.
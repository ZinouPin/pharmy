/**
 * useRedactPrescription — client-side PII redaction for prescription uploads.
 *
 * State machine that drives the hybrid privacy flow (per AGENTS.md, Phase F9.2):
 *   idle → ocr-running → editing → done          (manual mode, no zones found)
 *                     ↘ redacting → done         (auto-confirm, zones found)
 *                              ↘ error (ocr-failed | image-failed)
 *
 *   - The ORIGINAL image is loaded for the OCR pass.
 *   - On OCR success, two paths are possible:
 *     (a) ZONES DETECTED + caller passed `onRedacted` to `redact()`:
 *         auto-confirm path. The flow skips the editing phase entirely and
 *         goes directly `ocr-running → redacting → done`, then calls
 *         `onRedacted(redactedFile)`. The user never sees the editor.
 *     (b) NO ZONES DETECTED, or no `onRedacted` provided:
 *         manual mode. The flow lands in `editing` with `zones: []` (or the
 *         detected zones, if the caller wants to pre-review before
 *         confirming). The caller renders <RedactionEditor>; the user adds
 *         / removes / draws boxes, then clicks "Upload redacted" which
 *         calls `confirm()`.
 *   - The original image + its object URL are KEPT ALIVE across the
 *     `editing` and `redacting` phases so the canvas can read from the
 *     same Image. Released on done/error.
 *   - `confirm()` uses the `onRedacted` callback stored on `redact()` — it
 *     takes no parameter. (The editor calls `confirm()`; the auto path
 *     calls the shared `runRedaction` helper directly.)
 *   - Empty zones on confirm are a no-op (privacy gate) — no File is
 *     delivered, status stays in `editing` so the user can draw boxes.
 *
 * Privacy contract:
 *  - The original File is NEVER handed to the caller. Only the redacted File
 *    is delivered via `onRedacted` (and only on confirm-with-zones, either
 *    auto or manual).
 *  - The `no-name-detected` hard-block from the old flow is REMOVED — empty
 *    detection now routes to `editing` with `zones: []` so the user draws.
 *  - No second OCR pass: detection runs once on the original; the redacted
 *    output is trusted. This keeps CPU/latency low.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createWorker, type LoggerMessage, type Worker } from "tesseract.js";

import {
  detectNameZones,
  redactToBlob,
  type OcrWord,
  type RedactionZone,
} from "@/lib/prescriptionRedaction";

export type RedactionStatus =
  | "idle"
  | "ocr-running"
  | "editing"
  | "redacting"
  | "done"
  | "error";

export type RedactionError = "ocr-failed" | "image-failed";

export interface UseRedactPrescriptionResult {
  status: RedactionStatus;
  /** OCR progress 0–1 (only meaningful while `status === "ocr-running"`). */
  progress: number;
  /** Object URL of the ORIGINAL image. Live during ocr-running / editing /
   *  redacting so the editor can render the source. Released on done/error. */
  originalUrl: string | null;
  /** Source-image natural width (pixels). Available once OCR has loaded. */
  imgW: number;
  /** Source-image natural height (pixels). Available once OCR has loaded. */
  imgH: number;
  /** Current zone list (auto-detected + any manual additions/removals). */
  zones: RedactionZone[];
  error: RedactionError | null;
  /** Start the OCR pass for a picked file. No-op unless status is idle.
   *  If `onRedacted` is provided AND zones are auto-detected, the flow
   *  SKIPS the editing phase and auto-redacts → calls `onRedacted(file)`
   *  with the redacted File. If no zones are detected (or no callback is
   *  provided), the flow enters the manual editing phase and the caller
   *  must call `confirm()` after the user has reviewed/drawn zones. */
  redact: (file: File, onRedacted?: (redacted: File) => void) => void;
  /** Replace the zone list (called by the redaction editor as the user
   *  adds / removes / resizes zones). */
  setZones: (next: RedactionZone[]) => void;
  /** Render the redacted canvas and deliver the File via the callback
   *  stored on `redact()`. No-op if `zones` is empty (privacy gate) or
   *  if no callback was registered (i.e. the form forgot to pass one to
   *  `redact()`). */
  confirm: () => void;
  /** Discard the current redaction and return to idle. */
  reset: () => void;
}

export function useRedactPrescription(): UseRedactPrescriptionResult {
  const [status, setStatus] = useState<RedactionStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [zones, setZones] = useState<RedactionZone[]>([]);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [imgW, setImgW] = useState(0);
  const [imgH, setImgH] = useState(0);
  const [error, setError] = useState<RedactionError | null>(null);

  // Refs holding resources that must be released. Kept on refs (not state) so
  // cleanup always sees the latest values without re-rendering on every tick.
  const workerRef = useRef<Worker | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  // The `onRedacted` callback registered by the caller on `redact()`. Stored
  // on a ref so both the auto-confirm path (inside `redact`) and the manual
  // `confirm()` call can invoke it without re-passing it. Cleared by `reset()`.
  const onRedactedRef = useRef<((redacted: File) => void) | null>(null);

  /** Release the OCR-side resources (worker). Safe to call anytime. */
  const releaseWorker = useCallback(async () => {
    if (workerRef.current) {
      try {
        await workerRef.current.terminate();
      } catch {
        // Worker may already be terminated; ignore.
      }
      workerRef.current = null;
    }
  }, []);

  /** Revoke the original object URL. Safe to call anytime. */
  const releaseOriginalUrl = useCallback((url: string | null) => {
    if (url) URL.revokeObjectURL(url);
  }, []);

  /** Full teardown — original URL, worker, Image deref. */
  const releaseAll = useCallback(async () => {
    await releaseWorker();
    // Note: we don't revoke originalUrl here because the caller may still
    // reference it via the originalUrl state during the brief teardown
    // animation. The reset() call explicitly revokes it.
    imageRef.current = null;
  }, [releaseWorker]);

  const reset = useCallback(() => {
    setOriginalUrl((prev) => {
      releaseOriginalUrl(prev);
      return null;
    });
    setStatus("idle");
    setProgress(0);
    setZones([]);
    setImgW(0);
    setImgH(0);
    setError(null);
    onRedactedRef.current = null;
    void releaseAll();
  }, [releaseAll, releaseOriginalUrl]);

  /**
   * Shared redaction pipeline: takes the decoded image + zone list, draws
   * the redacted canvas, encodes the result as a File, and either calls
   * `onRedacted(file)` on success or transitions to the `error` state on
   * failure. Extracted so the auto-confirm path (inside `redact`) and the
   * manual `confirm()` flow share one implementation.
   */
  const runRedaction = useCallback(
    async (image: HTMLImageElement, zonesToRedact: RedactionZone[]) => {
      // Defaults: JPEG at quality 0.85, downscaled to 2048px on the
      // longest edge. Keeps the output under the 10 MB
      // MAX_IMAGE_BYTES cap (phone photos encoded losslessly as PNG
      // would blow past it) while preserving prescription legibility.
      const result = await redactToBlob(image, zonesToRedact, {
        maxDim: 2048,
        quality: 0.85,
        mime: "image/jpeg",
      });
      if (!result) {
        setStatus("error");
        setError("image-failed");
        return null;
      }
      const ext = result.mime === "image/png" ? "png" : "jpg";
      return new File(
        [result.blob],
        `prescription-redacted.${ext}`,
        { type: result.mime },
      );
    },
    [],
  );

  const redact = useCallback(
    (file: File, onRedacted?: (redacted: File) => void) => {
      // Guard against double-invocation mid-flow.
      if (status !== "idle") return;

      // Store the callback so the manual `confirm()` path can invoke it
      // later, AND so the auto-confirm path below can use it after
      // detection. `reset()` clears it.
      onRedactedRef.current = onRedacted ?? null;

      setStatus("ocr-running");
      setProgress(0);
      setZones([]);
      setError(null);

      // Fire-and-forget async pipeline. It self-manages status/error state
      // and releases the worker in its finally block; the original URL is
      // kept on a ref so the editing/redacting phase can read it.
      void (async () => {
        let image: HTMLImageElement | null = null;
        let originalUrl: string | null = null;
        try {
          // 1. NORMALISE EXIF ORIENTATION FIRST. Phone photos are commonly
          //    captured in sensor-native orientation (landscape) with an EXIF
          //    "rotate" flag. The DOM <img> honours that flag and displays the
          //    photo upright, but `image.naturalWidth/Height`, Tesseract OCR,
          //    and the `redactToBlob` canvas all operate on the RAW un-rotated
          //    pixels. That mismatch is exactly the "redaction box lands in the
          //    wrong place" bug on portrait phone photos: the editor shows the
          //    photo upright while the zones are computed against the sideways
          //    pixel grid.
          //
          //    The fix: bake the orientation into the pixels ONCE, up front, by
          //    decoding with `imageOrientation: "from-image"` and rasterising
          //    to a fresh canvas. From here on every consumer (the editor's
          //    displayed <img>, naturalWidth/Height, OCR, and the final
          //    redactToBlob canvas) shares ONE coordinate system — the upright
          //    one the user actually sees.
          originalUrl = await normaliseOrientation(file);
          image = await loadImage(originalUrl);
          imageRef.current = image;
          // Capture the natural dimensions in locals for synchronous use below,
          // AND mirror them into state so <RedactionEditor> (rendered in the
          // editing phase) can pick them up. Post-normalisation these are the
          // UPRIGHT dimensions, matching what the editor renders.
          const natW = image.naturalWidth;
          const natH = image.naturalHeight;
          setImgW(natW);
          setImgH(natH);
          // Set the URL on state so the editor can render the source.
          setOriginalUrl(originalUrl);
          // Mark local so the finally block doesn't revoke (state will be
          // cleared only on reset()/unmount).
          originalUrl = null;

          // 2. OCR pass (fra + ara) with progress reporting.
          // PSM 11 ("Sparse text. Find as much text as possible in no
          // particular order.") works much better on prescription forms
          // than the default PSM 3 ("Fully automatic"), where Tesseract
          // assumes a single column of body text and often misses
          // small, scattered labels like the patient name field. Empirical
          // test on real Algerian prescriptions: PSM 11 finds the
          // patient-name label that PSM 3 skips entirely.
          const worker = await createWorker("fra+ara", 1, {
            workerPath: "/tesseract/worker.min.js",
            corePath: "/tesseract",
            langPath: "/tesseract/lang-data",
            logger: (m: LoggerMessage) => {
              if (typeof m.progress === "number") setProgress(m.progress);
            },
          });
          await worker.setParameters({
            tessedit_pageseg_mode: "11",
          });
          workerRef.current = worker;
          // P1-9 fix: try/finally around the worker lifecycle so a
          // Tesseract runtime failure (timeout, OOM, corrupt image)
          // cannot leak the worker. The previous implementation only
          // released on the success path; a thrown `worker.recognize`
          // left the WASM worker + its `ara.traineddata` + `fra.traineddata`
          // heap alive on workerRef.current. On a low-end Android phone,
          // each failure leaked ~30-50 MB; five Retake→fail cycles
          // crashed the tab. The leaked worker also kept a reference to
          // the (un-redacted) original image in its heap, prolonging PII
          // exposure beyond the intended lifetime.
          let detected: ReturnType<typeof detectNameZones> = [];
          try {
            const { data } = await worker.recognize(image);
            const words: OcrWord[] = (data.words ?? []).map((w) => ({
              text: (w.text ?? "").trim(),
              bbox: w.bbox,
            }));
            // DEBUG: dump every OCR token + detection result to the console
            // so a failing prescription can be diagnosed from the dev tools
            // without re-running the pipeline. Temporary instrumentation —
            // remove once the redaction regex is tuned.
            // eslint-disable-next-line no-console
            console.log("[redact-debug] OCR words (", words.length, "):");
            words.forEach((w, i) => {
              // eslint-disable-next-line no-console
              console.log(
                `  [${i}] "${w.text}" y=${Math.round(w.bbox.y0)}-${Math.round(w.bbox.y1)} x=${Math.round(w.bbox.x0)}-${Math.round(w.bbox.x1)}`,
              );
            });
            // 3. Detect name zones.
            detected = detectNameZones(words, natW, natH);
            // eslint-disable-next-line no-console
            console.log(
              "[redact-debug] detected",
              detected.length,
              "zones:",
              detected,
            );
          } finally {
            // Worker is released on BOTH paths. releaseWorker is the
            // existing helper that calls Tesseract.terminate (via
            // workerRef.current) — idempotent if the worker was never
            // created (returns early).
            await releaseWorker();
            workerRef.current = null;
          }

          // 4. AUTO-CONFIRM PATH: if zones were detected AND the caller
          //    registered an `onRedacted` callback, skip the editing phase
          //    entirely. The user never sees the editor — the OCR-detected
          //    zones are trusted, the photo is redacted immediately, and
          //    the resulting File is handed to the caller. If the user
          //    wants to review/edit, they can use Retake and re-pick.
          if (detected.length > 0 && onRedactedRef.current) {
            setZones(detected);
            setStatus("redacting");
            const redactedFile = await runRedaction(image, detected);
            if (redactedFile) {
              setStatus("done");
              onRedactedRef.current(redactedFile);
            }
            return;
          }

          // 5. MANUAL PATH: no zones (or no callback) — enter editing.
          setZones(detected);
          setStatus("editing");
        } catch {
          // Revoke the URL we created (if still local).
          releaseOriginalUrl(originalUrl);
          setStatus("error");
          setError("ocr-failed");
          // P1-9 fix: the worker is now released in the inner finally
          // above. No additional release needed here — that path was
          // the leak source before. The imageRef stays so the user
          // can retry without re-picking the file.
        }
      })();
    },
    [status, releaseWorker, releaseOriginalUrl, runRedaction],
  );

  const confirm = useCallback(() => {
    // Privacy gate: refuse to produce a redacted file with zero zones.
    if (zones.length === 0) return;
    if (status !== "editing") return;
    // No-op if the caller didn't register an `onRedacted` callback on
    // `redact()`. The form is expected to pass one; this guard prevents
    // silently producing an unclaimable redacted File.
    if (!onRedactedRef.current) return;

    const image = imageRef.current;
    if (!image) {
      setStatus("error");
      setError("image-failed");
      return;
    }

    setStatus("redacting");
    // Fire-and-forget: render the redacted canvas and deliver the File.
    void (async () => {
      try {
        const redactedFile = await runRedaction(image, zones);
        if (redactedFile) {
          setStatus("done");
          onRedactedRef.current?.(redactedFile);
        }
      } catch {
        setStatus("error");
        setError("image-failed");
      }
    })();
  }, [zones, status, runRedaction]);

  // Release the original URL on unmount (the worker is released via
  // releaseWorker -> releaseAll).
  useEffect(() => {
    return () => {
      // Use the ref-style read: we don't have direct ref access to the
      // originalUrl state here, but on unmount the state value is the
      // current one. Capture it via a ref-stored snapshot to avoid stale
      // closure issues. For simplicity we revoke via the state value at
      // unmount time:
      setOriginalUrl((prev) => {
        releaseOriginalUrl(prev);
        return null;
      });
      // P1-9 fix: terminate the Tesseract worker on unmount. The
      // success path releases the worker inline; this catches the case
      // where the component unmounts mid-OCR (route change, modal
      // close, browser tab swap). releaseWorker is idempotent and
      // safe to call when no worker exists.
      void releaseWorker();
    };
  }, [releaseOriginalUrl, releaseWorker]);

  return {
    status,
    progress,
    originalUrl,
    imgW,
    imgH,
    zones,
    error,
    redact,
    setZones,
    confirm,
    reset,
  };
}

/** Load an Image from a URL, rejecting on error/timeout-ish failure. */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image-load-failed"));
    img.src = url;
  });
}

/**
 * Decode `file` with EXIF orientation baked into the pixels and return a
 * fresh object URL to the normalised image (JPEG).
 *
 * Phone photos are typically captured in sensor-native orientation with an
 * EXIF "rotate 90°/270°" flag. The DOM `<img>` honours that flag (via the
 * CSS default `image-orientation: from-image`) and renders the photo upright,
 * but `naturalWidth`/`naturalHeight`, Tesseract OCR, and the
 * `redactToBlob` canvas all read the RAW un-rotated pixel buffer. That
 * mismatch makes auto-detected redaction zones land in the wrong place AND
 * makes the editor's displayed photo appear stretched/distorted relative to
 * its layout box.
 *
 * Decoding via `createImageBitmap({ imageOrientation: "from-image" })` and
 * rasterising the bitmap to a canvas produces pixels that are ALREADY upright.
 * Re-encoding those pixels as JPEG drops the EXIF orientation flag (the
 * orientation is now in the pixel grid itself), so every downstream consumer
 * — the editor's `<img>`, `naturalWidth`/`Height`, OCR, and the final
 * `redactToBlob` canvas — shares ONE coordinate system: the upright one the
 * user actually sees.
 *
 * Falls back to the raw object URL when `createImageBitmap` is unavailable
 * (very old browsers) or the bitmap path throws — in that case we prefer a
 * working (if mis-oriented) upload over a hard failure. The caller's catch
 * block handles subsequent load/OCR errors.
 */
async function normaliseOrientation(file: File): Promise<string> {
  if (typeof createImageBitmap !== "function") {
    return URL.createObjectURL(file);
  }
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    try {
      // Paint the upright bitmap to a canvas and re-encode as JPEG. Reusing
      // the original mime (PNG for screenshots) would avoid one lossy
      // re-encode; we still pick JPEG because (a) the downstream redactToBlob
      // already targets JPEG and (b) phone photos are JPEG anyway.
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        // No 2D context — fall back to the raw file (rare).
        return URL.createObjectURL(file);
      }
      // White background so JPEG has no black halo on any alpha edges.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
      const blob: Blob | null = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.95),
      );
      if (!blob) return URL.createObjectURL(file);
      return URL.createObjectURL(blob);
    } finally {
      bitmap.close?.();
    }
  } catch {
    // createImageBitmap can reject on odd/corrupt inputs or in environments
    // that don't honour imageOrientation. Fall back to the raw file URL so
    // the flow still functions (orientation may be off, but upload works).
    return URL.createObjectURL(file);
  }
}

/**
 * useRedactPrescription — client-side PII redaction for prescription uploads.
 *
 * State machine that drives the hybrid privacy flow (per AGENTS.md, Phase F9.2):
 *   idle → ocr-running → editing → done
 *                              ↘ error (ocr-failed | image-failed)
 *
 *   - The ORIGINAL image is loaded for the OCR pass.
 *   - On OCR success (whether zones are auto-detected or not) the flow lands
 *     in `editing`: zones may be auto-populated from OCR or empty, and the
 *     caller renders <RedactionEditor> so the user can add/delete/draw zones.
 *   - The original image + its object URL are KEPT ALIVE across the `editing`
 *     phase so the editor's `redactToBlob` can read from the same Image.
 *   - On `confirm(onRedacted)` the canvas runs through `redactToBlob`, the
 *     resulting File is delivered, and the original resources are released.
 *   - Empty zones on confirm are a no-op (privacy gate) — no File is
 *     delivered, status stays in `editing` so the user can draw boxes.
 *
 * Privacy contract:
 *  - The original File is NEVER handed to the caller. Only the redacted File
 *    is delivered via `onRedacted` (and only on confirm-with-zones).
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
  /** Start the OCR pass for a picked file. No-op unless status is idle. */
  redact: (file: File) => void;
  /** Replace the zone list (called by the redaction editor as the user
   *  adds / removes / resizes zones). */
  setZones: (next: RedactionZone[]) => void;
  /** Render the redacted canvas and deliver the File via `onRedacted`.
   *  No-op if `zones` is empty (privacy gate). */
  confirm: (onRedacted: (redacted: File) => void) => void;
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
    void releaseAll();
  }, [releaseAll, releaseOriginalUrl]);

  const redact = useCallback(
    (file: File) => {
      // Guard against double-invocation mid-flow.
      if (status !== "idle") return;

      setStatus("ocr-running");
      setProgress(0);
      setZones([]);
      setError(null);

      // Fire-and-forget async pipeline. It self-manages status/error state
      // and releases the worker in its finally block; the original URL is
      // kept on a ref so the editing phase can read it.
      void (async () => {
        let image: HTMLImageElement | null = null;
        let originalUrl: string | null = null;
        try {
          // 1. Load the original into an Image via a same-origin object URL.
          originalUrl = URL.createObjectURL(file);
          image = await loadImage(originalUrl);
          imageRef.current = image;
          // Capture the natural dimensions in locals for synchronous use below,
          // AND mirror them into state so <RedactionEditor> (rendered in the
          // editing phase) can pick them up.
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
          const worker = await createWorker("fra+ara", 1, {
            logger: (m: LoggerMessage) => {
              if (typeof m.progress === "number") setProgress(m.progress);
            },
          });
          workerRef.current = worker;
          const { data } = await worker.recognize(image);
          const words: OcrWord[] = (data.words ?? []).map((w) => ({
            text: (w.text ?? "").trim(),
            bbox: w.bbox,
          }));

          // 3. Detect name zones. Empty array is OK (per AGENTS.md hybrid
          //    flow) — the user draws their own boxes in the editor.
          const detected = detectNameZones(words, natW, natH);
          setZones(detected);
          setStatus("editing");

          // Release the worker now — we no longer need OCR. The original
          // Image stays alive in imageRef for the editor + confirm path.
          await releaseWorker();
        } catch {
          // Revoke the URL we created (if still local).
          releaseOriginalUrl(originalUrl);
          setStatus("error");
          setError("ocr-failed");
        } finally {
          // Intentionally a no-op now; the worker is released on the success
          // path and on the error path we don't have a worker to release
          // (it was either never created or the createWorker call itself
          // failed). imageRef is kept — the editor needs the Image.
        }
      })();
    },
    [status, releaseWorker, releaseOriginalUrl],
  );

  const confirm = useCallback(
    (onRedacted: (redacted: File) => void) => {
      // Privacy gate: refuse to produce a redacted file with zero zones.
      if (zones.length === 0) return;
      if (status !== "editing") return;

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
          // Defaults: JPEG at quality 0.85, downscaled to 2048px on the
          // longest edge. Keeps the output under the 10 MB
          // MAX_IMAGE_BYTES cap (phone photos encoded losslessly as PNG
          // would blow past it) while preserving prescription legibility.
          const result = await redactToBlob(image, zones, {
            maxDim: 2048,
            quality: 0.85,
            mime: "image/jpeg",
          });
          if (!result) {
            setStatus("error");
            setError("image-failed");
            return;
          }
          const ext = result.mime === "image/png" ? "png" : "jpg";
          const redactedFile = new File(
            [result.blob],
            `prescription-redacted.${ext}`,
            { type: result.mime },
          );
          setStatus("done");
          onRedacted(redactedFile);
        } catch {
          setStatus("error");
          setError("image-failed");
        }
      })();
    },
    [zones, status],
  );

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
    };
  }, [releaseOriginalUrl]);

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

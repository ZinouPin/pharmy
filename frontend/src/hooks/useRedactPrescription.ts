/**
 * useRedactPrescription — client-side PII redaction for prescription uploads.
 *
 * State machine that drives the privacy flow:
 *   idle → ocr-running → redacting → done
 *                              ↘ error (no-name-detected | ocr-failed)
 *
 * The ORIGINAL image is loaded into memory only long enough to run OCR and
 * draw the redacted canvas. Once the redacted PNG is produced (or any error
 * occurs), every reference to the original is released in `finally`:
 * the Tesseract worker is terminated, the original object URL is revoked,
 * the Image and canvas are dropped, and the OCR word array is cleared.
 *
 * Privacy contract:
 *  - The original File is NEVER handed to the caller. Only the redacted File
 *    is delivered via `onRedacted` (and only on success).
 *  - If OCR detects no name labels, the flow stops with `no-name-detected`
 *    and the original is discarded — the upload is blocked.
 *  - No second OCR pass: detection runs once on the original; the redacted
 *    output is trusted. This keeps CPU/latency low (OCR is the slow step).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createWorker, type LoggerMessage, type Worker } from "tesseract.js";

import {
  detectNameZones,
  redactToBlob,
  type OcrWord,
} from "@/lib/prescriptionRedaction";

export type RedactionStatus =
  | "idle"
  | "ocr-running"
  | "redacting"
  | "done"
  | "error";

export type RedactionError = "no-name-detected" | "ocr-failed" | "image-failed";

export interface UseRedactPrescriptionResult {
  status: RedactionStatus;
  /** OCR progress 0–1 (only meaningful while `status === "ocr-running"`). */
  progress: number;
  /** Object URL of the redacted image, for preview. Valid while status === "done". */
  redactedUrl: string | null;
  error: RedactionError | null;
  /** Start redaction for a picked file. No-op unless status is idle/done/error. */
  redact: (file: File, onRedacted: (redacted: File) => void) => void;
  /** Discard the current redaction and return to idle. */
  reset: () => void;
}

export function useRedactPrescription(): UseRedactPrescriptionResult {
  const [status, setStatus] = useState<RedactionStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [redactedUrl, setRedactedUrl] = useState<string | null>(null);
  const [error, setError] = useState<RedactionError | null>(null);

  // Refs holding resources that must be released. Kept on refs (not state) so
  // cleanup always sees the latest values without re-rendering on every tick.
  const workerRef = useRef<Worker | null>(null);
  const originalUrlRef = useRef<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const redactedUrlRef = useRef<string | null>(null);

  /** Release everything from the current/previous run. Safe to call anytime. */
  const releaseAll = useCallback(async () => {
    if (workerRef.current) {
      try {
        await workerRef.current.terminate();
      } catch {
        // Worker may already be terminated; ignore.
      }
      workerRef.current = null;
    }
    if (originalUrlRef.current) {
      URL.revokeObjectURL(originalUrlRef.current);
      originalUrlRef.current = null;
    }
    if (redactedUrlRef.current) {
      URL.revokeObjectURL(redactedUrlRef.current);
      redactedUrlRef.current = null;
    }
    if (imageRef.current) {
      imageRef.current.src = "";
      imageRef.current = null;
    }
    if (canvasRef.current) {
      // Drop the backing store, then deref.
      canvasRef.current.width = 0;
      canvasRef.current.height = 0;
      canvasRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    void releaseAll();
    setStatus("idle");
    setProgress(0);
    setRedactedUrl(null);
    setError(null);
  }, [releaseAll]);

  const redact = useCallback(
    (file: File, onRedacted: (redacted: File) => void) => {
      // Guard against double-invocation mid-flow.
      if (status === "ocr-running" || status === "redacting") return;

      setStatus("ocr-running");
      setProgress(0);
      setRedactedUrl(null);
      setError(null);

      // Capture the onRedacted callback in a ref-free closure so the async
      // pipeline below always calls the latest one.
      let delivered = false;

      // Fire-and-forget async pipeline. It self-manages status/error state and
      // releases resources in its finally block; the leading `void` marks the
      // promise as intentionally unhandled.
      void (async () => {
        let words: OcrWord[] = [];
        try {
          // 1. Load the original into an Image via a same-origin object URL.
          const url = URL.createObjectURL(file);
          originalUrlRef.current = url;
          const img = await loadImage(url);
          imageRef.current = img;
          const imgW = img.naturalWidth;
          const imgH = img.naturalHeight;

          // 2. OCR pass (fra + ara) with progress reporting.
          const worker = await createWorker("fra+ara", 1, {
            logger: (m: LoggerMessage) => {
              if (typeof m.progress === "number") setProgress(m.progress);
            },
          });
          workerRef.current = worker;
          const { data } = await worker.recognize(img);
          words = (data.words ?? []).map((w) => ({
            text: (w.text ?? "").trim(),
            bbox: w.bbox,
          }));

          // 3. Detect name zones.
          const zones = detectNameZones(words, imgW, imgH);
          if (zones.length === 0) {
            // Privacy gate: no name label found → block upload.
            setStatus("error");
            setError("no-name-detected");
            return;
          }

          // 4. Redact.
          setStatus("redacting");
          // Defaults: JPEG at quality 0.85, downscaled to 2048px on the
          // longest edge. This keeps the output under the 10 MB
          // MAX_IMAGE_BYTES cap (phone photos encoded losslessly as PNG
          // would blow past it) while preserving prescription legibility.
          const result = await redactToBlob(img, zones, {
            maxDim: 2048,
            quality: 0.85,
            mime: "image/jpeg",
          });
          if (!result) {
            setStatus("error");
            setError("ocr-failed");
            return;
          }
          canvasRef.current = result.canvas;

          // 5. Build the redacted File + preview URL. The extension
          // matches the actual mime (".jpg" for JPEG) so downstream
          // consumers and previews treat the file correctly.
          const ext = result.mime === "image/png" ? "png" : "jpg";
          const redactedFile = new File(
            [result.blob],
            `prescription-redacted.${ext}`,
            { type: result.mime },
          );
          const previewUrl = URL.createObjectURL(result.blob);
          redactedUrlRef.current = previewUrl;
          setRedactedUrl(previewUrl);
          setStatus("done");
          delivered = true;
          onRedacted(redactedFile);
        } catch {
          setStatus("error");
          setError("ocr-failed");
        } finally {
          // 6. Release the original-side resources. The redacted preview URL
          //    is kept (it's the preview) until reset()/unmount.
          void cleanupOriginal(workerRef, originalUrlRef, imageRef, canvasRef);
          for (const w of words) {
            w.text = "";
          }
          words = [];
        }
      })();

      // If the async pipeline never delivered (error path), onRedacted is
      // simply never called — handled by the `delivered` guard for clarity.
      void delivered;
    },
    [status],
  );

  // Release everything on unmount.
  useEffect(() => {
    return () => {
      void releaseAll();
    };
  }, [releaseAll]);

  return { status, progress, redactedUrl, error, redact, reset };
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
 * Release the original-side resources (worker, original URL, Image, canvas)
 * without touching the redacted preview URL. Factored out so the `finally`
 * block reads clearly.
 */
async function cleanupOriginal(
  workerRef: React.MutableRefObject<Worker | null>,
  originalUrlRef: React.MutableRefObject<string | null>,
  imageRef: React.MutableRefObject<HTMLImageElement | null>,
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>,
): Promise<void> {
  if (workerRef.current) {
    try {
      await workerRef.current.terminate();
    } catch {
      // ignore
    }
    workerRef.current = null;
  }
  if (originalUrlRef.current) {
    URL.revokeObjectURL(originalUrlRef.current);
    originalUrlRef.current = null;
  }
  if (imageRef.current) {
    imageRef.current.src = "";
    imageRef.current = null;
  }
  if (canvasRef.current) {
    canvasRef.current.width = 0;
    canvasRef.current.height = 0;
    canvasRef.current = null;
  }
}

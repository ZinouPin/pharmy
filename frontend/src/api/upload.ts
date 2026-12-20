/**
 * Reusable multipart/form-data upload helper (F3.3).
 *
 * Built on the shared axios `api` instance so auth, 401/403/503 handling, and
 * request-id correlation all apply automatically. Adds three things the plain
 * `http()` wrapper can't: a typed upload-progress callback, AbortController
 * cancellation, and a normalized error surface.
 *
 *   const { promise, cancel } = uploadFile({
 *     url: "/requests",
 *     fields: { description: "Aspirin" },
 *     fileField: "image",
 *     file: selectedFile,
 *     onProgress: (p) => setPct(p.percent),
 *   });
 *
 * The backend contract (medication_request_service.py) constrains uploads:
 *   - allowed types: image/jpeg, image/png, image/webp
 *   - max size:      10 MB (MAX_IMAGE_BYTES)
 *   - error codes:   413 too large · 415 wrong type · 409 too many active ·
 *                    429 rate limited · 507 low disk · 400/401/403
 */
import { api, toHttpError, HttpError } from "@/api/client";
import type { AxiosProgressEvent } from "axios";

/** Fields is a flat record of scalar/Blob/list values (multipart-safe).
 *
 *  - ``string`` and ``Blob`` are appended as a single part under ``key``.
 *  - ``(string|Blob)[]`` is appended as one part per entry under ``key``,
 *    so the server receives it as a list (FastAPI collects repeated
 *    form fields into a ``list[str]``).
 */
export type MultipartFields = Record<
  string,
  string | Blob | (string | Blob)[] | undefined
>;

export interface UploadProgress {
  /** 0–100, rounded. Stays at 0 until the first progress event. */
  percent: number;
  /** Bytes uploaded so far (0 until the first event). */
  loaded: number;
  /** Total bytes to upload, when known. */
  total: number | null;
  /** True once the request body has fully left the client. */
  done: boolean;
}

export interface UploadOptions {
  /** Endpoint path (relative to baseURL, same as `http()`). */
  url: string;
  /** Form fields in addition to the file (e.g. { description }). */
  fields?: MultipartFields;
  /** Name of the multipart part that carries the file. */
  fileField: string;
  /** The file to upload. */
  file: Blob;
  /** Optional filename override (defaults to the File's name or "upload"). */
  filename?: string;
  /** Optional content type for the file part. */
  contentType?: string;
  /** Streamed progress callback (fires on the axios progress hook). */
  onProgress?: (progress: UploadProgress) => void;
  /** Optional external AbortSignal to cancel the upload. */
  signal?: AbortSignal;
  /** Override the axios timeout (ms). Defaults to the global 20s. */
  timeout?: number;
  /** HTTP method (default POST). */
  method?: "POST" | "PUT";
}

export interface UploadHandle<T> {
  /** The promise that resolves with the typed response. Rejects with HttpError. */
  promise: Promise<T>;
  /** Cancel the in-flight upload. */
  cancel: () => void;
}

/** Build a fresh FormData from the file + extra fields. */
function buildFormData(opts: UploadOptions): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(opts.fields ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      // Repeated key — one part per entry. ``form.append`` (not
      // ``form.set``) so every entry is kept, not just the last.
      for (const v of value) form.append(key, v);
    } else {
      form.set(key, value);
    }
  }
  const filename = opts.filename ?? (opts.file instanceof File ? opts.file.name : "upload");
  form.set(opts.fileField, opts.file, filename);
  return form;
}

/** Map an axios progress event to the normalized UploadProgress shape. */
function toProgress(event: AxiosProgressEvent): UploadProgress {
  const total = event.total ?? null;
  const percent =
    total && total > 0 ? Math.min(100, Math.round((event.loaded / total) * 100)) : 0;
  return { percent, loaded: event.loaded, total, done: (event.progress ?? 0) >= 1 };
}

/**
 * Start a cancellable, observable multipart upload.
 *
 * Letting axios set the multipart Content-Type (we DON'T pass one) is
 * deliberate: axios injects the correct `boundary=...` for the FormData it
 * serializes. A manually-supplied boundary-free header breaks the parse.
 */
export function uploadFile<T>(opts: UploadOptions): UploadHandle<T> {
  const controller = new AbortController();

  // Bridge an external signal (if any) onto our own controller so a caller
  // can pass a React Query / route-level AbortSignal.
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  const cancel = () => controller.abort();

  const promise = api
    .request<T>({
      method: opts.method ?? "POST",
      url: opts.url,
      data: buildFormData(opts),
      signal: controller.signal,
      timeout: opts.timeout,
      onUploadProgress: opts.onProgress ? (e) => opts.onProgress?.(toProgress(e)) : undefined,
      // Note: NO Content-Type header — see function doc.
    })
    .then((response) => response.data)
    .catch((err: unknown) => {
      // Translate axios cancellation into a recognizable HttpError (status 0).
      const code = (err as { code?: string } | null | undefined)?.code;
      if (controller.signal.aborted || code === "ERR_CANCELED") {
        throw new HttpError("Upload cancelled.", { status: 0, isNetwork: false });
      }
      throw toHttpError(err);
    });

  return { promise, cancel };
}

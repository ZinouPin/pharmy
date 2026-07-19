/**
 * Prescription-image validation (F3.2).
 *
 * Mirrors the backend's upload constraints (medication_request_service.py) so
 * we reject obviously-invalid files BEFORE the network round-trip and give an
 * instant, friendly message. The backend remains authoritative (defence in
 * depth) — these are client-side UX guards only.
 *
 *   allowed types: image/jpeg, image/png, image/webp, image/heic, image/heif
 *   allowed exts:  .jpg .jpeg .png .webp .jfif .heic .heif
 *   max size:      10 MB
 */
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export const ALLOWED_IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "jfif", "heic", "heif"] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export type ImageValidationError =
  | "missing"
  | "wrongType"
  | "wrongExtension"
  | "tooLarge";

export interface ImageValidationResult {
  ok: boolean;
  /** Present when ok === false. */
  error?: ImageValidationError;
  /** Human label, stable across locales for testing. */
  message: string;
}

const MESSAGES: Record<ImageValidationError, string> = {
  missing: "Please choose a prescription photo.",
  wrongType: "Image must be JPG, PNG, WEBP, HEIC, or HEIF.",
  wrongExtension: "Image must be a .jpg, .png, .webp, .jfif, .heic, or .heif file.",
  tooLarge: "Image must be under 10MB.",
};

/** Extract a lowercase extension (without the dot) from a filename. */
export function fileExtension(file: { name?: string }): string {
  const name = file.name ?? "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Validate a candidate prescription image. */
export function validateImageFile(file: File | null | undefined): ImageValidationResult {
  if (!file) {
    return { ok: false, error: "missing", message: MESSAGES.missing };
  }
  const type = (file.type || "").toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.includes(type as (typeof ALLOWED_IMAGE_TYPES)[number])) {
    return { ok: false, error: "wrongType", message: MESSAGES.wrongType };
  }
  const ext = fileExtension(file);
  if (!ALLOWED_IMAGE_EXTENSIONS.includes(ext as (typeof ALLOWED_IMAGE_EXTENSIONS)[number])) {
    return { ok: false, error: "wrongExtension", message: MESSAGES.wrongExtension };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: "tooLarge", message: MESSAGES.tooLarge };
  }
  return { ok: true, message: "" };
}

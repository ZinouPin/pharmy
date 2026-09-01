/**
 * Friendly error mapping for upload endpoints (create-request + pharmacist
 * registration document).
 *
 * The backend (medication_request_service.py / pharmacist_registration_service
 * + global handlers) returns a discrete status code for each failure mode;
 * this maps each to a calm, actionable message plus a hint of what the user
 * can do next. Kept pure so it can be unit-tested without React/network.
 */
import { HttpError } from "@/api/client";

export interface UploadErrorMessage {
  title: string;
  body?: string;
}

export type UploadContext = "create-request" | "pharmacist-registration";

/** Per-context copy overrides for the status codes whose wording depends on
 *  which upload flow produced the error (a photo vs a registration document). */
interface ContextCopy {
  generic: string;
  unsupported: { title: string; body: string };
  tooLarge: { title: string; body: string };
  rateLimited: { title: string; body: string };
}

const COPY: Record<UploadContext, ContextCopy> = {
  "create-request": {
    generic: "We couldn't post your request.",
    unsupported: { title: "Unsupported image type.", body: "Use a JPG, PNG, or WEBP image." },
    tooLarge: { title: "That photo is too large.", body: "Images must be under 10MB." },
    rateLimited: { title: "You've posted a lot of requests recently.", body: "Please wait a little and try again." },
  },
  "pharmacist-registration": {
    generic: "We couldn't complete your registration.",
    unsupported: { title: "Unsupported document type.", body: "Use a PDF, JPG, PNG, or WEBP file." },
    tooLarge: { title: "That document is too large.", body: "Files must be under 10MB." },
    rateLimited: { title: "Too many registration attempts.", body: "Please wait a little and try again." },
  },
};

/**
 * Map a thrown upload error to a friendly message. Returns null when the error
 * is a client-side cancellation (no message needed — the user chose to cancel).
 *
 * ``context`` selects the copy for the flow that produced the error; it
 * defaults to the create-request flow so existing callers are unchanged.
 */
export function mapUploadError(
  err: unknown,
  context: UploadContext = "create-request",
): UploadErrorMessage | null {
  const copy = COPY[context];
  if (!(err instanceof HttpError)) {
    return { title: copy.generic, body: "Please try again." };
  }
  const { status, message } = err;

  switch (status) {
    case 0:
      // Cancellation / no network — silent for cancellation, friendly for network.
      return err.isNetwork
        ? { title: "We can't reach the server.", body: "Check your connection and try again." }
        : null;
    case 400:
      return { title: "That file couldn't be uploaded.", body: "Make sure it's a clear, valid file under 10MB." };
    case 401:
      return { title: "Your session ended.", body: "Please sign in again." };
    case 403:
      return { title: "You can't do that right now.", body: message };
    case 409:
      return {
        title: "You have too many active requests.",
        body: "Fulfil, cancel, or let one expire before creating another.",
      };
    case 413:
      return copy.tooLarge;
    case 415:
      return copy.unsupported;
    case 422:
      // The create-request flow uses 422 for several distinct outcomes:
      //  (a) medication AI validation rejected the image (server returns
      //      a friendly "doesn't look like a medication" detail),
      //  (b) medication prohibited DCI (server returns "not accepted"),
      //  (c) the patient request schema failed (e.g. wilaya missing,
      //      invalid prescription_mode) — the server's `message` is the
      //      safe-to-show field error.
      // We can disambiguate by `message`.
      if (
        context === "create-request" &&
        typeof message === "string" &&
        message.toLowerCase().includes("medication product")
      ) {
        return {
          title: "Photo not recognized",
          body: "Please upload a clear photo of a medication box, bottle, package, or blister pack.",
        };
      }
      if (
        context === "create-request" &&
        typeof message === "string" &&
        message.toLowerCase().includes("not accepted")
      ) {
        return {
          title: "Medication not accepted",
          body: "This medication is not accepted by Pharmy, so the request cannot be submitted.",
        };
      }
      return { title: message || copy.generic };
    case 429:
      return copy.rateLimited;
    case 503:
      // The create-request flow uses 503 for "AI provider unavailable".
      // Anything else under 503 is also a server-side unavailability —
      // surface a single retry-friendly copy in both cases.
      return {
        title: "Verification temporarily unavailable",
        body: "We couldn't verify your medication photo right now. Please try again in a moment.",
      };
    case 507:
      return { title: "The server is low on storage.", body: "Please try again in a few minutes." };
    default:
      if (status >= 500) {
        return { title: "Something went wrong on our side.", body: "Please try again." };
      }
      return { title: message || copy.generic };
  }
}


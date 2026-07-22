/**
 * Medication requests API (F1.4). Mirrors /requests/* endpoints.
 *
 * Note the role split baked into the backend:
 *  - patient-only:  create, mine, history, detail, fulfill, extend, delete
 *  - pharmacist:    feed, active, search, respond, image
 */
import { http } from "@/api/client";
import { uploadFile, type UploadProgress, type UploadHandle } from "@/api/upload";
import type {
  MedicationRequestFeedItem,
  MedicationRequestPublicItem,
  MedicationRequestRead,
  PaginatedMedicationRequests,
  PharmacyResponseRead,
  RequestStatus,
  RequestType,
  ResponseStatus,
} from "@/types/domain";

export interface SearchParams {
  search?: string;
  status?: RequestStatus;
  /** Request type filter ("prescription" or "medication"). Omit for both. */
  request_type?: RequestType;
  created_after?: string;
  created_before?: string;
  limit?: number;
  offset?: number;
}

export const requestsApi = {
  /* ---- patient ---- */

  /** POST /requests — multipart (image + description + wilaya codes). */
  create(payload: {
    image: File;
    description?: string;
    with_chifa: boolean;
    /** Prescription type chosen at creation ("full" or "specific"). */
    prescription_mode?: "full" | "specific";
    /** Request type discriminator. Default "prescription" (the existing
     *  flow). Set to "medication" for a medication-photo upload, which
     *  triggers server-side AI validation. */
    request_type?: RequestType;
    /** When true, the request enters pending_manual_review for admin moderation.
     *  Prescription-only — ignored for medication requests. */
    manual_review?: boolean;
    wilaya_codes: string[];
  }): Promise<MedicationRequestRead> {
    const form = new FormData();
    form.set("image", payload.image);
    if (payload.description) form.set("description", payload.description);
    form.set("with_chifa", payload.with_chifa ? "true" : "false");
    if (payload.prescription_mode) {
      form.set("prescription_mode", payload.prescription_mode);
    }
    if (payload.request_type) {
      form.set("request_type", payload.request_type);
    }
    if (payload.manual_review) {
      form.set("manual_review", "true");
    }
    // Repeated key for the list — FastAPI collects into a list[str].
    for (const code of payload.wilaya_codes) form.append("wilaya_codes", code);
    return http<MedicationRequestRead>({
      method: "POST",
      url: "/requests",
      data: form,
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  /**
   * POST /requests — multipart with upload progress + cancellation (F3.3).
   *
   * Preferred over `create()` for the patient request form: it surfaces
   * onUploadProgress and an AbortController so the screen can show a progress
   * bar and a Cancel button. Returns a handle so the caller can cancel mid-flight.
   */
  createWithProgress(payload: {
    image: File;
    description?: string;
    with_chifa: boolean;
    /** Prescription type chosen at creation ("full" or "specific"). */
    prescription_mode?: "full" | "specific";
    /** Request type discriminator. Default "prescription". */
    request_type?: RequestType;
    /** When true, the request enters pending_manual_review for admin moderation.
     *  Prescription-only — ignored for medication requests. */
    manual_review?: boolean;
    wilaya_codes: string[];
    onProgress?: (progress: UploadProgress) => void;
    signal?: AbortSignal;
    /** Override the axios timeout (ms). Defaults to the global 20s. */
    timeout?: number;
  }): UploadHandle<MedicationRequestRead> {
    return uploadFile<MedicationRequestRead>({
      url: "/requests",
      fileField: "image",
      file: payload.image,
      fields: {
        ...(payload.description ? { description: payload.description } : undefined),
        with_chifa: payload.with_chifa ? "true" : "false",
        ...(payload.prescription_mode
          ? { prescription_mode: payload.prescription_mode }
          : undefined),
        ...(payload.request_type
          ? { request_type: payload.request_type }
          : undefined),
        ...(payload.manual_review ? { manual_review: "true" } : undefined),
        // Repeated key — sent as one FormData part per code so FastAPI
        // collects it into ``list[str]``.
        wilaya_codes: payload.wilaya_codes,
      },
      onProgress: payload.onProgress,
      signal: payload.signal,
      timeout: payload.timeout,
    });
  },

  /** GET /requests/me — patient's active requests. */
  mine(): Promise<MedicationRequestRead[]> {
    return http<MedicationRequestRead[]>({ method: "GET", url: "/requests/me" });
  },

  /** GET /requests/history — patient's terminal requests. */
  patientHistory(): Promise<MedicationRequestRead[]> {
    return http<MedicationRequestRead[]>({ method: "GET", url: "/requests/history" });
  },

  /** GET /requests/{id} — owner detail. */
  detail(id: string): Promise<MedicationRequestRead> {
    return http<MedicationRequestRead>({ method: "GET", url: `/requests/${id}` });
  },

  /** POST /requests/{id}/extend — +24h, once. */
  extend(id: string): Promise<MedicationRequestRead> {
    return http<MedicationRequestRead>({ method: "POST", url: `/requests/${id}/extend` });
  },

  /** POST /requests/{id}/confirm-fulfillment — either party confirms.
   *  The responding pharmacist OR the owning patient may call this; any
   *  other caller gets 403. Capped at 2 confirm cycles — the 3rd attempt
   *  returns 409 on the backend. */
  confirmFulfillment(id: string): Promise<MedicationRequestRead> {
    return http<MedicationRequestRead>({
      method: "POST",
      url: `/requests/${id}/confirm-fulfillment`,
    });
  },

  /** POST /requests/{id}/undo-fulfillment — either party re-opens a
   *  fulfilled request. Returns the request back to active with the
   *  accepted_response_id cleared. */
  undoFulfillment(id: string): Promise<MedicationRequestRead> {
    return http<MedicationRequestRead>({
      method: "POST",
      url: `/requests/${id}/undo-fulfillment`,
    });
  },

  /** DELETE /requests/{id} — permanently remove an active/expired request. */
  delete(id: string): Promise<void> {
    return http<void>({ method: "DELETE", url: `/requests/${id}` });
  },

  /* ---- pharmacist ---- */

  /** GET /requests — paginated anonymous feed. */
  feed(page = 1, pageSize = 20): Promise<PaginatedMedicationRequests> {
    return http<PaginatedMedicationRequests>({
      method: "GET",
      url: "/requests",
      params: { page, page_size: pageSize },
    });
  },

  /** GET /requests/active — privacy-safe list. */
  active(): Promise<MedicationRequestPublicItem[]> {
    return http<MedicationRequestPublicItem[]>({ method: "GET", url: "/requests/active" });
  },

  /** GET /requests/search — privacy-safe search/filter. */
  search(params: SearchParams): Promise<MedicationRequestPublicItem[]> {
    return http<MedicationRequestPublicItem[]>({
      method: "GET",
      url: "/requests/search",
      params,
    });
  },

  /** GET /requests/{id}/image — FileResponse (owner or approved pharmacist). */
  imageUrl(id: string): string {
    // Returned as a URL path; callers fetch it with credentials to obtain a
    // blob for secure <img> rendering (see media.ts).
    return `/requests/${id}/image`;
  },

  /** POST /requests/{id}/responses — pharmacist responds YES/NO. */
  respond(id: string, responseStatus: ResponseStatus): Promise<PharmacyResponseRead> {
    return http<PharmacyResponseRead>({
      method: "POST",
      url: `/requests/${id}/responses`,
      data: { response_status: responseStatus },
    });
  },
} as const;

/** Convenience type for the pharmacist feed item union. */
export type FeedItem = MedicationRequestFeedItem;

/**
 * Pharmacy responses + my-requests API (F1.4).
 * Mirrors /responses/* and /my-requests/* endpoints.
 */
import { http } from "@/api/client";
import type {
  AcceptResponseResult,
  MedicationRequestRead,
  PatientRequestResponses,
  PharmacyResponseRead,
  ResponseStatus,
} from "@/types/domain";

export const responsesApi = {
  /* ---- pharmacist ---- */

  /** GET /responses/history — requests this pharmacist responded to. */
  pharmacistHistory(): Promise<MedicationRequestRead[]> {
    return http<MedicationRequestRead[]>({ method: "GET", url: "/responses/history" });
  },

  /** POST /responses/{requestId} — respond YES/NO (alt route to /requests). */
  respond(requestId: string, responseStatus: ResponseStatus): Promise<PharmacyResponseRead> {
    return http<PharmacyResponseRead>({
      method: "POST",
      url: `/responses/${requestId}`,
      data: { response_status: responseStatus },
    });
  },

  /* ---- patient ---- */

  /** GET /my-requests/{id}/responses — aggregated, privacy-safe responses. */
  myRequestResponses(id: string): Promise<PatientRequestResponses> {
    return http<PatientRequestResponses>({
      method: "GET",
      url: `/my-requests/${id}/responses`,
    });
  },

  /** GET /responses/request/{requestId} — list responses (owner). */
  forRequest(requestId: string): Promise<PharmacyResponseRead[]> {
    return http<PharmacyResponseRead[]>({
      method: "GET",
      url: `/responses/request/${requestId}`,
    });
  },

  /** POST /responses/{responseId}/accept — accept → pending_fulfillment. */
  accept(responseId: string): Promise<AcceptResponseResult> {
    return http<AcceptResponseResult>({
      method: "POST",
      url: `/responses/${responseId}/accept`,
    });
  },

  /** POST /responses/{responseId}/cancel-acceptance — roll back a pending
   *  acceptance (pending_fulfillment → active). */
  cancelAcceptance(responseId: string): Promise<AcceptResponseResult> {
    return http<AcceptResponseResult>({
      method: "POST",
      url: `/responses/${responseId}/cancel-acceptance`,
    });
  },

  /** GET /responses/by-request/{requestId}/mine — the pharmacist's own
   *  response for a request, or null if they haven't responded.
   *
   *  Phase 17 — this is the source of truth for "did I respond?" and "what
   *  was my response id?". The React Query cache also keeps a copy so the
   *  same-session POST is instant, but a hard reload (or another tab) needs
   *  the server to confirm — the cache will be empty in that case. */
  myResponse(requestId: string): Promise<PharmacyResponseRead | null> {
    return http<PharmacyResponseRead | null>({
      method: "GET",
      url: `/responses/by-request/${requestId}/mine`,
    });
  },

  /** POST /responses/by-request/{requestId}/cancel-my-response — pharmacist
   *  withdraws their response after the patient accepted them. Request
   *  returns to active; other pharmacies can respond again. */
  cancelMyResponse(requestId: string): Promise<PharmacyResponseRead> {
    return http<PharmacyResponseRead>({
      method: "POST",
      url: `/responses/by-request/${requestId}/cancel-my-response`,
    });
  },
} as const;

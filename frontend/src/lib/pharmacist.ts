/**
 * Pharmacist-side privacy-safe domain mapping (F4).
 *
 * The pharmacist must NEVER see patient identity. Two backend payloads are
 * involved here, and neither is rendered raw:
 *
 *  - `MedicationRequestPublicItem` — already privacy-safe (no patient_id /
 *    image_path / name). Used by GET /requests/search (the feed + detail source).
 *  - `MedicationRequestRead`       — the FULL schema, returned by
 *    GET /responses/history, which DOES carry `patient_id` and `image_path`.
 *
 * To guarantee no render path can ever touch identity fields, we route BOTH
 * through picklist mappers that copy only the allow-listed subset into a
 * pharmacist UI model. Components import these UI types, never the raw DTOs
 * (per blueprint §14.3 — "UI never imports raw DTOs directly").
 */
import type {
  MedicationRequestPublicItem,
  MedicationRequestRead,
  PharmacistAnalytics,
  RequestStatus,
  RequestType,
  ResponseStatus,
} from "@/types/domain";
import type { PrescriptionModeField } from "@/lib/prescription";
export { isFullPrescription } from "@/lib/prescription";

/**
 * The ONLY request shape a pharmacist screen may hold. Deliberately omits
 * `patient_id`, `image_path`, and any raw user-identifying field. The image is
 * reachable only via the per-request authenticated blob endpoint.
 *
 * ``patientPhone`` is conditionally included based on the pharmacy's
 * phone-disclosure perk status (server-enforced). The patient name is NEVER
 * included — pharmacies identify requests by request_id and the prescription
 * image, not by who posted.
 *
 * ``prescriptionMode`` is the wire-level field from the backend. NULL for
 * legacy pre-feature rows; the helpers in ``@/lib/prescription`` fall back to
 * a description-presence heuristic for those.
 *
 * ``requestType`` is the medication vs prescription discriminator
 * (see AGENTS.md "Medication request type"). Always populated by the backend;
 * legacy rows default to "prescription".
 */
export interface PharmacistRequestView {
  id: string;
  description: string | null;
  status: RequestStatus;
  expiresAt: string;
  extensionCount: number;
  acceptedResponseId: string | null;
  withChifa: boolean;
  createdAt: string;
  patientPhone: string | null;
  prescriptionMode: PrescriptionModeField;
  requestType: RequestType;
}

/**
 * A history row: a request the pharmacist already responded to, plus their own
 * response when known. Again, no patient identity.
 *
 * NOTE on `responseStatus`: GET /responses/history returns only the request
 * list (no per-response YES/NO). The pharmacist's own response status is
 * therefore captured client-side from successful POST /responses/{id} calls
 * and stored in the React Query cache (see useRespondToRequest). When the
 * status is not yet known (e.g. a response made on another device before this
 * session), it is `null` and the row renders under a neutral "Responded" group.
 */
export interface PharmacistHistoryItem extends PharmacistRequestView {
  /** The pharmacist's own YES/NO for this request, when known this session. */
  responseStatus: ResponseStatus | null;
  /** When the pharmacist responded, when known this session. */
  responseCreatedAt: string | null;
}

/** KPIs derived from GET /analytics/pharmacist, for the dashboard cards. */
export interface PharmacistKpis {
  totalResponses: number;
  acceptedResponses: number;
  declinedResponses: number;
  /** Yes-responses that the patient went on to fulfil. */
  fulfilledRequests: number;
  /** acceptedResponses / totalResponses, 0 when no responses yet. */
  acceptanceRate: number;
}

/**
 * Map a privacy-safe public item (GET /requests/search) to the pharmacist UI
 * model. Input is already clean; the mapper exists so every pharmacist surface
 * goes through one typed boundary and the UI type stays the single contract.
 */
export function toPharmacistRequestView(
  item: MedicationRequestPublicItem,
): PharmacistRequestView {
  return {
    id: item.id,
    description: item.description,
    status: item.status,
    expiresAt: item.expires_at,
    extensionCount: item.extension_count,
    acceptedResponseId: item.accepted_response_id,
    withChifa: item.with_chifa,
    createdAt: item.created_at,
    patientPhone: "phone" in item.patient ? item.patient.phone : null,
    prescriptionMode: item.prescription_mode ?? null,
    requestType: item.request_type,
  };
}

/**
 * Map a FULL MedicationRequestRead (from GET /responses/history) to the
 * pharmacist history UI model. The pharmacist's own response status is
 * attached when known from the client cache; otherwise null (see the
 * PharmacistHistoryItem note above).
 *
 * Only the allow-listed fields are read — `patient_id` and `image_path` are
 * intentionally never destructured, so they cannot leak into a render path
 * even if a future maintainer edits this function carelessly.
 */
export function toPharmacistHistoryItem(
  item: MedicationRequestRead,
  response?: { response_status: ResponseStatus; created_at: string } | null,
): PharmacistHistoryItem {
  return {
    id: item.id,
    description: item.description,
    status: item.status,
    expiresAt: item.expires_at,
    extensionCount: item.extension_count,
    acceptedResponseId: item.accepted_response_id,
    withChifa: item.with_chifa,
    createdAt: item.created_at,
    responseStatus: response?.response_status ?? null,
    responseCreatedAt: response?.created_at ?? null,
    prescriptionMode: item.prescription_mode ?? null,
    requestType: item.request_type,
    patientPhone: null,
  };
}

/**
 * True when the request has no typed description — i.e. the patient picked
 * "Ordonnance complète" and the pharmacist must rely entirely on the
 * prescription photo. Used by the feed card and the detail view to surface
 * a clear "Full prescription" label instead of the generic
 * "Untitled prescription request" fallback (which made the request look
 * broken/empty to the pharmacist).
 *
 * Now lives in @/lib/prescription so the patient-side surfaces can use the
 * same logic. Re-exported above for backward compatibility.
 */

/**
 * Derive dashboard KPIs from GET /analytics/pharmacist.
 *
 * `yes_responses` are treated as "accepted" (the pharmacist offered to fulfil)
 * and `no_responses` as "declined". The acceptance rate is the share of the
 * pharmacist's YES offers that the patient actually fulfilled, when available
 * via `fulfilled_requests`; otherwise it falls back to yes/total.
 */
export function toKpis(analytics: PharmacistAnalytics): PharmacistKpis {
  const total = analytics.total_responses;
  const yes = analytics.yes_responses;
  const fulfilled = analytics.fulfilled_requests;
  // Acceptance rate: fulfilments over YES offers when fulfilment data exists,
  // otherwise the pharmacist's YES share of all responses. Guard divide-by-zero.
  let acceptanceRate = 0;
  if (yes > 0) {
    acceptanceRate = fulfilled > 0 ? fulfilled / yes : yes / total;
  }
  return {
    totalResponses: total,
    acceptedResponses: yes,
    declinedResponses: analytics.no_responses,
    fulfilledRequests: fulfilled,
    acceptanceRate,
  };
}

/** "37%" style label for an acceptance rate in [0,1]. */
export function formatAcceptanceRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "0%";
  if (rate >= 1) return "100%";
  return `${Math.round(rate * 100)}%`;
}

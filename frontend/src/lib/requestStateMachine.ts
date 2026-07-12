/**
 * Medication-request state machine (F3.6).
 *
 * A PURE model of which patient actions are allowed for a request, mirroring the
 * backend's transitions (medication_request_service.py) so the UI can never
 * surface an invalid affordance:
 *
 *   active             → extend (+24h, once) · accept a response (→ pending_fulfillment)
 *   pending_fulfillment→ cancel acceptance (→ active)
 *   fulfilled          → view the accepted response
 *   expired            → create a similar request · (extend also revives expired)
 *   cancelled          → terminal (no CTA; the backend has no cancel endpoint)
 *
 * Phase 17 splits acceptance from fulfilment: the patient's "accept" puts the
 * request into `pending_fulfillment`, and only the responding pharmacist can
 * transition it to `fulfilled`. The patient retains a cancel affordance
 * (`cancelAcceptance`) so they can change their mind before the pharmacy
 * confirms.
 *
 * Pure + dependency-free so it's exhaustively unit-testable without React or
 * the network. Components import `allowedRequestActions` and render only what
 * it returns.
 */
import type { MedicationRequestRead, RequestStatus } from "@/types/domain";
import { msUntil } from "@/lib/time";

/** The discrete actions a patient can take on a request from its current state. */
export type RequestAction =
  | "extend" // add 24h (active-but-not-yet-extended, or expired)
  | "acceptResponse" // pick a pharmacy response (→ pending_fulfillment)
  | "viewAccepted" // open the response that was accepted (pending_fulfillment / fulfilled)
  | "cancelAcceptance" // roll back a pending acceptance (pending_fulfillment → active)
  | "createSimilar" // clone this request's details into a new draft
  | "viewResponses" // browse pharmacist responses (read-only)
  | "confirmFulfillment" // patient confirms they received the medication (pending_fulfillment → fulfilled)
  | "undoFulfillment"; // either party re-opens a fulfilled request (fulfilled → active)

export interface RequestStateInput {
  status: RequestStatus;
  /** ISO-8601 expiry; used to distinguish a live active request from an
   *  technically-active-but-past-deadline one the scheduler hasn't closed yet. */
  expiresAt: string;
  /** Number of extensions already used (backend allows exactly one). */
  extensionCount: number;
  /** Set once a response has been accepted (status ∈ {pending_fulfillment, fulfilled}). */
  acceptedResponseId: string | null;
  /** Number of times this request has been confirmed. Capped at 2 on the
   *  backend; the 3rd confirm attempt returns 409. Undo doesn't decrement.
   *  Optional for callers that don't have the field on a legacy request
   *  (default 0 — no confirms yet). */
  fulfillmentCycles?: number;
}

/** Build the minimal input the state machine needs from a full request. */
export function toRequestStateInput(r: MedicationRequestRead): RequestStateInput {
  return {
    status: r.status,
    expiresAt: r.expires_at,
    extensionCount: r.extension_count,
    acceptedResponseId: r.accepted_response_id,
    fulfillmentCycles: r.fulfillment_cycles ?? 0,
  };
}

/** True when the request's deadline has passed but the backend still reports
 *  it as active (the expiry scheduler may not have run yet). */
export function isDeadlinePassed(input: RequestStateInput): boolean {
  return msUntil(input.expiresAt) <= 0;
}

/** Whether the extend action is available: at most one extension, never on a
 *  fulfilled/cancelled/pending_fulfilment request. Covers both active and
 *  expired-but-revivable. Phase 17: pending_fulfilment requires the patient to
 *  cancel acceptance first, so extend is suppressed in that state. */
export function canExtend(input: RequestStateInput): boolean {
  if (
    input.status === "fulfilled" ||
    input.status === "cancelled" ||
    input.status === "pending_fulfillment"
  ) {
    return false;
  }
  return input.extensionCount < 1;
}

/** Whether the accept-response action is available: only while the request is
 *  active AND before its deadline (the backend rejects expired fulfillment). */
export function canAcceptResponse(input: RequestStateInput): boolean {
  return input.status === "active" && !isDeadlinePassed(input);
}

/** Whether the patient can roll back a pending acceptance. Phase 17: only
 *  while the request is in `pending_fulfillment`. */
export function canCancelAcceptance(input: RequestStateInput): boolean {
  return input.status === "pending_fulfillment";
}

/**
 * Resolve the full set of patient actions available for a request, given its
 * current state. Order is intentional (most-promising action first) but callers
 * are free to re-order for layout.
 */
export function allowedRequestActions(input: RequestStateInput): RequestAction[] {
  switch (input.status) {
    case "active": {
      const actions: RequestAction[] = [];
      if (canAcceptResponse(input)) actions.push("acceptResponse");
      actions.push("viewResponses");
      if (canExtend(input)) actions.push("extend");
      return actions;
    }
    case "pending_fulfillment":
      // Phase 17 (extended) — the patient can now confirm the
      // fulfilment themselves if the pharmacy is slow. The undo path is
      // still pending_fulfillment → active via cancelAcceptance.
      return [
        "viewAccepted",
        "confirmFulfillment",
        "cancelAcceptance",
        "viewResponses",
      ];
    case "fulfilled":
      // Either party can undo (capped by fulfillment_cycles < 2 on
      // confirm, not on undo). The action is always available here.
      return ["viewAccepted", "undoFulfillment", "viewResponses"];
    case "expired":
      // An expired request can be revived once (extend) or cloned (similar).
      return ["createSimilar", ...(canExtend(input) ? (["extend"] as const) : [])];
    case "cancelled":
      return ["createSimilar"];
    default:
      return [];
  }
}

/** Convenience predicate used to gate individual buttons. */
export function hasAction(input: RequestStateInput, action: RequestAction): boolean {
  return allowedRequestActions(input).includes(action);
}

/** The set of statuses the patient "My requests" screen groups into tabs. */
export const REQUEST_TAB_STATUSES = ["active", "fulfilled", "expired"] as const;
export type RequestTabStatus = (typeof REQUEST_TAB_STATUSES)[number];

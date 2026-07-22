/**
 * Shared prescription-mode helpers (full vs. specific).
 *
 * The patient picks one of two modes when creating a request:
 *  - "full":      the patient uploaded a photo of the entire prescription;
 *                 no typed description is required (and the form hides the
 *                 textarea). The pharmacist must read the photo to respond.
 *  - "specific":  the patient typed a medication name (and optionally notes);
 *                 the form requires the description to be non-empty.
 *
 * The mode is persisted on the backend (medication_requests.prescription_mode)
 * so both patient and pharmacist surfaces can render the correct label without
 * relying on heuristics. For legacy pre-feature rows the column is NULL and we
 * fall back to the description-presence heuristic, so existing requests keep
 * rendering correctly.
 */

export type PrescriptionMode = "full" | "specific";

/** The wire field's full type, including legacy NULL. */
export type PrescriptionModeField = PrescriptionMode | null;

/**
 * True when the request has no typed description — i.e. the patient picked
 * "Ordonnance complète" and the pharmacist must rely entirely on the
 * prescription photo. Used by the feed card and the detail view (both
 * patient- and pharmacist-facing) to surface a clear "Full prescription"
 * label instead of the generic "Untitled prescription request" fallback.
 *
 * Prefers the persisted mode field when present, falls back to the
 * description-presence heuristic for legacy NULL rows. Accepts both the
 * snake_case wire field (`prescription_mode`, used by `MedicationRequestRead`
 * and the public/feed DTOs) and the camelCase view field
 * (`prescriptionMode`, used by `PharmacistRequestView`) so callers don't
 * have to adapt.
 */
export function isFullPrescription(input: {
  description?: string | null;
  /** Wire field — patient-side DTOs use this. */
  prescription_mode?: PrescriptionModeField;
  /** View field — pharmacist UI models use this. */
  prescriptionMode?: PrescriptionModeField;
  /** Wire field — patient-side DTOs use snake_case. */
  request_type?: string | null;
  /** View field — pharmacist UI models use camelCase. */
  requestType?: string | null;
}): boolean {
  // Medication requests have no prescription-mode concept — the
  // photo IS the medication. Never show a "Full prescription" badge
  // regardless of description or legacy DB value. The type is conveyed
  // by the <RequestTypeBadge> already rendered next to it.
  const reqType = input.request_type ?? input.requestType;
  if (reqType === "medication") return false;
  const mode = input.prescription_mode ?? input.prescriptionMode ?? null;
  if (mode === "full") return true;
  if (mode === "specific") return false;
  // Legacy row (NULL) — fall back to the original heuristic.
  return !input.description?.trim();
}

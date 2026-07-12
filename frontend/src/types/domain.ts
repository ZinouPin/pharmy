/**
 * Pharmy domain types.
 *
 * These mirror the backend Pydantic schemas documented in
 * FRONTEND_BLUEPRINT.md §2 (API contract). They are the single source of truth
 * for the frontend's view of the data; UI components import from here, not from
 * raw axios payloads.
 *
 * Enums are string-literal unions to keep them nominal and exhaustively
 * checkable (the `noUncheckedIndexedAccess` + `strict` flags help here).
 */

/* ------------------------------------------------------------------ User */

export type UserRole = "patient" | "pharmacist" | "admin";

/**
 * User status semantics differ slightly by role:
 *  - patient:   active
 *  - pharmacist: pending -> approved | rejected (or suspended)
 *  - admin:     active
 * The union is the superset the backend can return.
 */
export type UserStatus =
  | "active"
  | "pending"
  | "approved"
  | "rejected"
  | "suspended";

export interface User {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  status: UserStatus;
  created_at: string;
}

/* ------------------------------------------------------------- Auth / API */

export interface TokenResponse {
  access_token: string;
  token_type: "bearer";
}

export interface AuthUser extends User {
  /** Bearer access token; kept alongside the user for convenience. */
  token: string;
}

/** Normalized backend error envelope: { detail, request_id? }. */
export interface ApiErrorPayload {
  detail: string;
  request_id?: string;
}

/* ------------------------------------------------ Medication requests */

export type RequestStatus =
  | "active"
  | "pending_fulfillment"
  | "fulfilled"
  | "expired"
  | "cancelled";

/**
 * Prescription type the patient chose when creating the request.
 *  - "full":     the patient uploaded a photo of the entire prescription;
 *                no typed description is required.
 *  - "specific": the patient typed a medication name; description is
 *                required and non-empty.
 * NULL for legacy pre-feature rows. The frontend falls back to a
 * description-presence heuristic (see @/lib/prescription) for those.
 */
export type PrescriptionMode = "full" | "specific";

/** Full detail — only returned to the owning patient. */
export interface MedicationRequestRead {
  id: string;
  patient_id: string;
  image_path: string;
  description: string | null;
  status: RequestStatus;
  expires_at: string;
  extension_count: number;
  accepted_response_id: string | null;
  /** Wall-clock timestamp the responding pharmacist confirmed fulfilment.
   *  Populated only after the two-step fulfilment flow completes. */
  fulfilled_at?: string | null;
  /** The pharmacy response that confirmed fulfilment. Mirrors
   *  accepted_response_id in practice but kept distinct for analytics. */
  fulfilled_by_response_id?: string | null;
  with_chifa: boolean;
  prescription_mode: PrescriptionMode | null;
  /** Wilaya codes the patient picked to diffuse this request to.
   *  Empty for legacy pre-feature rows. */
  wilaya_codes: string[];
  /** Number of times this request has been confirmed (patient or
   *  pharmacist). Capped at 2 — the 3rd confirm attempt returns 409
   *  on the backend. Undo doesn't decrement. */
  fulfillment_cycles: number;
  created_at: string;
}

/** Anonymous feed item (pharmacist-facing). No patient info, signed image_url. */
export interface MedicationRequestFeedItem {
  id: string;
  description: string | null;
  image_url: string;
  created_at: string;
  expires_at: string;
  with_chifa: boolean;
  prescription_mode: PrescriptionMode | null;
  wilaya_codes: string[];
  fulfillment_cycles: number;
}

/** Identity-safe public projection for pharmacy-facing surfaces (id only).
 *  Patient name is intentionally absent — pharmacists identify requests
 *  by request_id, not by who posted. Phone is also hidden unless the
 *  pharmacy has the explicit phone-disclosure perk. */
export interface UserPublic {
  id: string;
}

/** Patient projection that also exposes phone (only for perked pharmacists).
 *  Patient name is never included, even here — see UserPublic rationale. */
export interface UserWithPhoneRead extends UserPublic {
  phone: string | null;
}

/** Privacy-safe list/search item (pharmacist-facing). */
export interface MedicationRequestPublicItem {
  id: string;
  description: string | null;
  status: RequestStatus;
  expires_at: string;
  extension_count: number;
  accepted_response_id: string | null;
  with_chifa: boolean;
  prescription_mode: PrescriptionMode | null;
  /** Wilaya codes the patient picked to diffuse this request to.
   *  Empty for legacy pre-feature rows. */
  wilaya_codes: string[];
  fulfillment_cycles: number;
  created_at: string;
  patient: UserPublic | UserWithPhoneRead;
}

export interface PaginatedMedicationRequests {
  items: MedicationRequestFeedItem[];
  total: number;
  page: number;
  page_size: number;
}

/* ------------------------------------------------ Pharmacy responses */

export type ResponseStatus = "YES" | "NO";

export interface PharmacyResponseRead {
  id: string;
  request_id: string;
  response_status: ResponseStatus;
  created_at: string;
}

/** Patient-facing response item.
 *  Pharmacy identity (name + address) is ONLY populated for YES responses —
 *  the patient needs to know which pharmacy to visit. NO responses are
 *  anonymised so the patient never learns which pharmacy declined.
 *  The fields stay on the schema with `null` values for NO rows so the
 *  wire shape is stable; the frontend gates its reveal on response_status.
 *  Pharmacist user-level identity (id, phone) is always hidden. */
export interface PatientResponseItem {
  id: string;
  response_status: ResponseStatus;
  created_at: string;
  pharmacy_name?: string | null;
  pharmacy_address?: string | null;
}

export interface PatientRequestResponses {
  request_id: string;
  responses: PatientResponseItem[];
}

export interface AcceptResponseResult {
  request_id: string;
  response_id: string;
  status: RequestStatus;
}

/* ------------------------------------------------------ Notifications */

export type NotificationType =
  | "response_received"
  | "request_fulfilled"
  | "request_expired"
  | "pharmacist_approved"
  | "pharmacist_rejected"
  | "account_suspended"
  | "account_reactivated"
  | "response_result"
  | "new_request"
  | "acceptance_pending"
  | "fulfillment_confirmed"
  | "fulfillment_reversed"
  | "acceptance_cancelled";

export interface NotificationRead {
  id: string;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string | null;
}

export interface UnreadCount {
  unread_count: number;
}

export interface MarkAllReadResult {
  updated_count: number;
}

/* --------------------------------------------------------- Dashboards */

export interface PatientDashboard {
  active_requests: number;
  fulfilled_requests: number;
  expired_requests: number;
  cancelled_requests: number;
  total_requests: number;
}

export interface PharmacistDashboard {
  responses_sent: number;
  yes_responses: number;
  no_responses: number;
  active_requests_available: number;
}

export interface AdminDashboardStats {
  total_users: number;
  total_patients: number;
  total_pharmacists: number;
  pending_pharmacists: number;
  active_requests: number;
  fulfilled_requests: number;
}

/* ------------------------------------------------------------- Analytics */

export interface PatientAnalytics {
  total_requests: number;
  active_requests: number;
  fulfilled_requests: number;
  expired_requests: number;
  cancelled_requests: number;
}

export interface PharmacistAnalytics {
  total_responses: number;
  yes_responses: number;
  no_responses: number;
  fulfilled_requests: number;
}

/* ----------------------------------------------------------------- Admin */

export interface PendingPharmacist {
  user_id: string;
  name: string;
  phone: string;
  pharmacy_name: string;
  pharmacy_address: string;
  /** Wilaya codes the pharmacist wants to receive requests from.
   *  Empty for legacy pre-feature rows. */
  wilaya_codes: string[];
  created_at: string;
}

export interface AdminUserListItem {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
  status: UserStatus;
  created_at: string;
}

/**
 * Admin view of a single user. Today this is structurally identical to the
 * list item, but kept as a named type so the detail endpoint can grow fields
 * (e.g. last-login, audit summary) without touching call sites that read the
 * list shape.
 */
export type AdminUserDetail = AdminUserListItem;

export interface AuditLog {
  id: string;
  actor_user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string | null;
  created_at: string;
}

export interface MaintenanceStatus {
  enabled: boolean;
}

export interface MessageResponse {
  message: string;
}

export interface PharmacyAdmin {
  user_id: string;
  phone: string;
  name: string;
  pharmacy_name: string;
  pharmacy_address: string;
  /** Wilaya codes the pharmacist wants to receive requests from.
   *  Empty for legacy pre-feature rows. */
  wilaya_codes: string[];
  status: UserStatus;
  phone_perk_granted: boolean;
  created_at: string;
}

export interface PharmacyPerkResponse {
  user_id: string;
  phone_perk_granted: boolean;
  message: string;
}

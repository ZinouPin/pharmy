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
  | "cancelled"
  | "pending_manual_review"
  | "compliance_review_pending";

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

/**
 * Request type discriminator. Two types share the same row table:
 *  - "prescription": the existing flow (OCR + redaction + manual review).
 *    Default for every legacy row; no client opt-in needed.
 *  - "medication": a photo of an actual medication product, validated
 *    server-side by an AI call. No OCR, no redaction, no manual review.
 * Both types share the same lifecycle, image column, wilaya filter,
 * and CASCADE rules. See AGENTS.md "Medication request type".
 */
export type RequestType = "prescription" | "medication";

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
  /** Request type discriminator. Always populated by the backend
   *  (legacy rows default to "prescription"). */
  request_type: RequestType;
  created_at: string;
  /** Number of pharmacy responses (YES + NO) on this request.
   *  Populated by the backend on `/requests/me`, `/requests/history`,
   *  and `/requests/{id}` (a single batched COUNT(*) over the page —
   *  no N+1). Defaults to 0 on legacy shapes / older server builds. */
  response_count?: number;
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
  /** Request type discriminator. Drives the per-type icon on the
   *  pharmacist feed. */
  request_type: RequestType;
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
  /** Request type discriminator. Drives the per-type icon on the
   *  pharmacist feed and the per-type tab filter. */
  request_type: RequestType;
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
 *  Pharmacist user-level identity (id, phone) is always hidden.
 *
 *  ``navigation_perk_granted`` follows the same privacy boundary: True on
 *  YES responses from perked pharmacies, None on NO responses (so the
 *  patient never learns the perk state of an anonymous NO). When True,
 *  the patient sees a navigation icon and Google Maps directions
 *  auto-open on accept. */
export interface PatientResponseItem {
  id: string;
  response_status: ResponseStatus;
  created_at: string;
  pharmacy_name?: string | null;
  pharmacy_address?: string | null;
  navigation_perk_granted?: boolean | null;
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
  | "acceptance_cancelled"
  | "manual_review_approved"
  | "manual_review_rejected"
  | "manual_review_expired";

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
  pending_manual_reviews: number;
  approved_manual_reviews: number;
  rejected_manual_reviews: number;
  expired_manual_reviews: number;
  pending_compliance_reviews: number;
}

/* ------------------------------------------- Admin Operations & Analytics */

/**
 * Discriminated union of every event kind the live operations feed can
 * emit. Mirrors the backend's `AdminEventKind` Literal. The frontend
 * switches on this to pick the icon + colour.
 */
export type AdminEventKind =
  | "request_created"
  | "request_prescription_created"
  | "request_medication_created"
  | "ai_compliance_completed"
  | "request_entered_manual_review"
  | "request_entered_compliance_review"
  | "manual_review_approved"
  | "manual_review_rejected"
  | "manual_review_expired"
  | "compliance_review_approved"
  | "compliance_review_rejected"
  | "compliance_review_expired"
  | "pharmacist_response_yes"
  | "pharmacist_response_no"
  | "request_fulfilled"
  | "request_cancelled"
  | "request_expired"
  | "pharmacist_approved"
  | "pharmacist_rejected"
  | "request_deleted_by_admin"
  | "image_replaced_by_admin";

export interface OperationsKpis {
  total_prescription_requests: number;
  total_medication_requests: number;
  total_requests: number;
  pending_requests: number;
  accepted_requests: number;
  rejected_requests: number;
  fulfilled_requests: number;
  compliance_review_requests: number;
  today_requests: number;
  this_week_requests: number;
  this_month_requests: number;
}

export interface StatusDistribution {
  status: string;
  count: number;
}

export interface DailyTrendPoint {
  day: string;
  count: number;
  request_type: "prescription" | "medication" | "all";
}

export interface PerformanceMetrics {
  avg_seconds_to_first_response: number | null;
  avg_seconds_to_fulfillment: number | null;
  avg_seconds_total_completion: number | null;
  fulfillment_rate: number;
  rejection_rate: number;
  compliance_review_rate: number;
}

export interface AiAnalytics {
  total_ai_analyses: number;
  compliance_reviews_triggered: number;
  admin_approved_after_ai: number;
  admin_rejected_after_ai: number;
  true_positive_rate: number;
  false_positive_rate: number;
}

export interface TopPharmacyItem {
  pharmacist_id: string;
  pharmacy_name: string;
  total_responses: number;
  yes_responses: number;
  fulfilled_count: number;
  distinct_requests: number;
  fulfillment_rate: number | null;
  acceptance_rate: number | null;
  avg_response_seconds: number | null;
}

export interface TopPharmaciesResponse {
  items: TopPharmacyItem[];
}

export type HealthStatus =
  | "healthy"
  | "warning"
  | "critical"
  | "unknown"
  | "not_applicable"
  | "disabled";

export interface HealthCard {
  key: string;
  label: string;
  status: HealthStatus;
  value: string | null;
  detail: string | null;
}

export interface SystemHealthSnapshot {
  cards: HealthCard[];
  active_pharmacists: number;
  active_users: number;
  queue_pending_manual_reviews: number;
  queue_pending_compliance_reviews: number;
  queue_unassigned_active: number;
  avg_api_response_ms: number | null;
  error_rate_24h: number | null;
  snapshot_at: string;
}

export interface AdminEvent {
  id: string;
  kind: AdminEventKind;
  title: string;
  description: string;
  request_id: string | null;
  request_type: "prescription" | "medication" | null;
  pharmacy_name: string | null;
  assigned_pharmacist: string | null;
  actor_name: string | null;
  occurred_at: string;
}

export interface AdminEventListResponse {
  items: AdminEvent[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface AdminRequestListItem {
  id: string;
  patient_id: string;
  patient_name: string | null;
  patient_phone: string | null;
  status: RequestStatus;
  request_type: "prescription" | "medication";
  prescription_mode: "full" | "specific" | null;
  with_chifa: boolean;
  wilaya_codes: string[];
  description: string | null;
  expires_at: string;
  created_at: string;
  fulfilled_at: string | null;
  fulfillment_cycles: number;
  response_count: number;
  image_path: string | null;
  has_compliance_report: boolean;
}

export interface AdminRequestListResponse {
  items: AdminRequestListItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminTimelineEntry {
  id: string;
  kind: string;
  title: string;
  description: string;
  actor_name: string | null;
  occurred_at: string;
}

export interface AdminResponseSummary {
  id: string;
  response_status: "YES" | "NO";
  pharmacy_id: string;
  pharmacy_name: string | null;
  pharmacist_name: string | null;
  response_at: string;
}

export interface AdminRequestDetail {
  id: string;
  patient_id: string;
  patient_name: string | null;
  patient_phone: string | null;
  status: RequestStatus;
  request_type: "prescription" | "medication";
  prescription_mode: "full" | "specific" | null;
  with_chifa: boolean;
  wilaya_codes: string[];
  description: string | null;
  image_path: string;
  expires_at: string;
  extension_count: number;
  fulfillment_cycles: number;
  fulfilled_at: string | null;
  accepted_response_id: string | null;
  fulfilled_by_response_id: string | null;
  created_at: string;
  compliance_status: string | null;
  compliance_provider: string | null;
  compliance_checked_at: string | null;
  compliance_report: Record<string, { detected: boolean; confidence: number }> | null;
  compliance_review_expires_at: string | null;
  manual_review_expires_at: string | null;
  manual_review_locked_by: string | null;
  manual_review_lock_expires_at: string | null;
  response_count: number;
  yes_responses: number;
  no_responses: number;
  fanned_out_to_count: number;
  responses: AdminResponseSummary[];
  timeline: AdminTimelineEntry[];
}

export interface RequestDeleteImpactRead {
  request_id: string;
  status: string;
  request_type: "prescription" | "medication";
  expires_at: string;
  response_count: number;
  file_to_delete: string | null;
}

export interface RequestDeleteResponse {
  message: string;
  request_id: string;
  deleted: {
    response_count: number;
    file_deleted: boolean;
  };
}

export interface OperationsDashboardResponse {
  kpis: OperationsKpis;
  status_distribution: StatusDistribution[];
  daily_trend: DailyTrendPoint[];
  performance: PerformanceMetrics;
  ai_analytics: AiAnalytics;
  top_pharmacies: TopPharmacyItem[];
  date_from: string;
  date_to: string;
}

export type OperationsSort = "created_at_desc" | "created_at_asc" | "status_asc";
export type TopPharmaciesSortBy =
  | "volume"
  | "fulfillment_rate"
  | "speed"
  | "acceptance_rate";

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
  /** Read-time resolved actor display name (null for system actions and
   *  deleted actors — callers fall back to the UUID). Optional so older
   *  cached payloads still type-check. */
  actor_name?: string | null;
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
  /** When True, the patient who accepts this pharmacy's YES response gets
   *  a navigation icon on the response card and Google Maps directions
   *  auto-open on accept. Admin-managed; defaults to False. */
  navigation_perk_granted: boolean;
  /** Admin-controlled GPS coordinates. Independent from the
   *  pharmacist-entered pharmacy_address; null means "no GPS". */
  gps_latitude: number | null;
  gps_longitude: number | null;
  created_at: string;
}

export interface PharmacyPerkResponse {
  user_id: string;
  phone_perk_granted: boolean;
  navigation_perk_granted: boolean;
  message: string;
}

export interface GpsLocationResponse {
  user_id: string;
  gps_latitude: number | null;
  gps_longitude: number | null;
  message: string;
}

/* -------------------------------------------------- Admin user deletion */

/** Preflight count of what a user deletion will cascade (F9.3). */
export interface DeleteImpact {
  medication_requests: number;
  pharmacy_responses: number;
  notifications: number;
  files_to_delete: number;
}

/** Actual counts after a successful DELETE (the audit trail). */
export interface UserDeletedCounts {
  medication_requests: number;
  pharmacy_responses: number;
  notifications: number;
  files_to_delete: number;
}

/** Response envelope for ``DELETE /admin/users/{id}``. */
export interface UserDeleteResponse {
  message: string;
  deleted: UserDeletedCounts;
}

/* -------------------------------------------- Manual review moderation */

export interface LockStatus {
  locked_by: string | null;
  locked_by_name: string | null;
  lock_expires_at: string | null;
  is_current_admin: boolean;
  message?: string | null;
}

export interface ManualReviewListItem {
  id: string;
  patient_name: string;
  patient_phone: string;
  submitted_at: string;
  waiting_seconds: number;
  expires_at: string;
  seconds_remaining: number;
  lock: LockStatus;
}

export interface ManualReviewDetail {
  id: string;
  patient_name: string;
  patient_phone: string;
  submitted_at: string;
  expires_at: string;
  seconds_remaining: number;
  description: string | null;
  lock: LockStatus;
  image_path: string;
}

export interface ManualReviewListResponse {
  items: ManualReviewListItem[];
  total: number;
}

export interface ManualReviewApprovedResponse {
  message: string;
  request_id: string;
  status: string;
}

export interface ManualReviewRedactResponse {
  message: string;
  request_id: string;
  image_path: string;
  status: string;
}

/* ----------------------------------------- Compliance review moderation */

export interface ComplianceIndicatorResult {
  detected: boolean;
  confidence: number;
}

export interface ComplianceReviewListItem {
  id: string;
  patient_name: string;
  patient_phone: string;
  submitted_at: string;
  waiting_seconds: number;
  expires_at: string;
  seconds_remaining: number;
  compliance_status: string | null;
  compliance_provider: string | null;
  lock: LockStatus;
}

export interface ComplianceReviewDetail {
  id: string;
  patient_name: string;
  patient_phone: string;
  submitted_at: string;
  expires_at: string;
  seconds_remaining: number;
  description: string | null;
  compliance_report: Record<string, ComplianceIndicatorResult> | null;
  compliance_provider: string | null;
  compliance_checked_at: string | null;
  lock: LockStatus;
  image_path: string;
}

export interface ComplianceReviewListResponse {
  items: ComplianceReviewListItem[];
  total: number;
}

export interface ComplianceReviewApprovedResponse {
  message: string;
  request_id: string;
  status: string;
}

export interface ComplianceReviewRedactResponse {
  message: string;
  request_id: string;
  image_path: string;
  status: string;
}

/* --------------------------------------------------------- Photo Purge (F11) */

export interface AdminPhotoPurgeImpact {
  total_files: number;
  stale_files: number;
}

export interface AdminPhotoPurgeAllResponse {
  message: string;
  deleted_prescription_images: number;
  duration_seconds: number;
}

export interface AdminPhotoPurgeStaleResponse {
  message: string;
  deleted_prescription_images: number;
  duration_seconds: number;
}

export interface AdminPhotoPreviewItem {
  request_id: string;
  image_path: string;
  created_at: string;
  age_seconds: number;
  patient_id: string;
  patient_name: string;
  patient_phone: string;
}

export interface AdminPhotoPreviewResponse {
  scope: string;
  total: number;
  offset: number;
  limit: number;
  retention_seconds: number;
  items: AdminPhotoPreviewItem[];
}

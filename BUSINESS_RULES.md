# Pharmy Business Rules

> Canonical business logic for the patient-to-pharmacy prescription marketplace.
> Every rule here is derived from the codebase (services, models, routers).
> Last updated based on codebase analysis.

---

## 1. User Roles & Statuses

### Roles
- **patient** — individual requesting medication
- **pharmacist** — pharmacy professional fulfilling requests
- **admin** — platform operator managing the system

### Statuses
| Role | Valid Statuses | Notes |
|---|---|---|
| patient | `active`, `suspended` | Active immediately on registration |
| pharmacist | `pending`, `approved`, `rejected`, `suspended` | Must be approved by admin before accessing feed |
| admin | `active` | Seeded via CLI tool |

### Registration Rules
- Patients register with phone (`0XXXXXXXXX` format) + name + password → immediate `active` status.
- Pharmacists register with phone + name + password + pharmacy_name + pharmacy_address + wilaya_codes (≥1) + proof_document → immediate `pending` status.
- Admins are created via CLI (`create_admin.py`) — not through the registration endpoint.
- Phone is universally unique (UNIQUE index on `users.phone`). Concurrent registration races produce a clean 409 via `IntegrityError` catch.

### Auth Rules
- **Phone** (`0XXXXXXXXX`, exactly 10 digits) is the login key. No email in the system.
- Login returns a JWT containing `sub` (user UUID), `role`, `ver` (token_version), `iat`, `exp`.
- **Non-approved pharmacists** receive uniform 401 at login (same message as wrong password) — no status enumeration.
- JWT tokens carry `token_version` at issue time; each protected request compares it to the DB value. Bump on suspend/logout-all/password-reset → instant invalidation of all prior tokens.
- Token version bump is atomic (`UPDATE ... SET token_version = token_version + 1 RETURNING`), NOT read-modify-write.

### Brute-Force Protection
- Per-IP failure limit (`LOGIN_MAX_IP_FAILURES`, default 10) within sliding window (`LOGIN_WINDOW_SECONDS`, 300s) → 429.
- Per-phone failure limit (`LOGIN_MAX_EMAIL_FAILURES`, default 5) within same window → 429.
- After phone limit exceeded, account locked for `LOGIN_LOCKOUT_SECONDS` (600s) → 423.
- Successful login clears the failure history for that phone (prevents priming DoS).
- Failed login attempts are recorded in `login_attempts` table; records purged after 30 days.

---

## 2. Medication Requests

### Lifecycle
```
active → pending_fulfillment → fulfilled
  ↓            ↓
expired     (reverted via cancel_acceptance → active)
cancelled
```

### States
| Status | Meaning | Transitions To |
|---|---|---|
| `active` | Open for pharmacist responses; not expired | `pending_fulfillment`, `expired`, `cancelled` |
| `pending_fulfillment` | Patient accepted a response; awaiting pharmacist confirmation | `fulfilled`, `active` (via cancel) |
| `fulfilled` | Confirmed by either party (terminal) | (none — but undo-fulfillment can revert to active) |
| `expired` | TTL exceeded without fulfilment | (none) |
| `cancelled` | Patient deleted before fulfilment | (none) |

### Creation Rules
- Patient must upload a prescription image (JPEG/PNG/WebP, max 10 MB).
- At least one wilaya code must be selected (422 otherwise).
- Description is optional, but when `prescription_mode="specific"`, description is required and non-empty.
- **Upload limits enforced** before any file I/O:
  - Max 5 active requests per patient (`MAX_ACTIVE_REQUESTS_PER_PATIENT`).
  - Max 20 uploads per hour (`UPLOAD_RATE_LIMIT`).
  - Free disk must be > 512 MB (`MIN_FREE_DISK_BYTES`).
- Image is validated: content type, file extension, magic bytes (rejects renamed executables), EXIF stripping.
- Saved via Storage abstraction with generated UUID filename (original filename never persisted).
- Request TTL: 24 hours (`REQUEST_TTL_HOURS`).
- One extension allowed (adds another 24h).
- Cannot extend fulfilled, cancelled, or pending_fulfillment requests.
- Deleted requests: only active/expired (not fulfilled or pending_fulfillment). Image deleted best-effort post-transaction.

### Wilaya Targeting
- Patient picks ≥1 wilaya at creation → request visible only to pharmacists whose `wilaya_codes` intersect.
- Matching algorithm: set intersection (`has_intersection`).
- Legacy requests (empty `wilaya_codes`) are invisible to the new wilaya-filtered feed.
- Pharmacist notification fan-out respects wilaya targeting: only pharmacists with matching codes are notified.

### Fulfilment Lifecycle (Two-Step)
1. Patient accepts a YES response → status becomes `pending_fulfillment`, `accepted_response_id` set.
2. Pharmacist (or patient) confirms fulfilment → status becomes `fulfilled`, `fulfilled_at` + `fulfilled_by_response_id` stamped.
3. Either party can undo fulfilment → status reverts to `active`, pointers cleared.
4. **Cycle cap**: max 2 confirms per request (`fulfillment_cycles < 2`). Undo does NOT decrement the counter.
5. Auth-before-status ordering: authorization check (403) runs BEFORE status check (409) to prevent state leakage.

---

## 3. Pharmacy Responses

### Response Values
- **YES** — pharmacy can fulfil the request.
- **NO** — pharmacy cannot fulfil the request.

### Rules
- A pharmacist may respond to a request only once (enforced by unique constraint + service-level pre-check).
- Response is only allowed while request is `active` AND not expired.
- YES response notifies the patient: "A pharmacy responded YES to your request."
- NO response notifies the patient: "A pharmacy responded NO to your request."
- Pharmacist can cancel their own response (withdraw) only when it is the currently accepted response and request is in `pending_fulfillment`. Rolls request back to `active`.

### Privacy Boundaries (Patient View)
- **YES responses**: pharmacy name + address + navigation_perk_granted are visible.
- **NO responses**: pharmacy name, address, and navigation_perk_granted are NULL (anonymised).
- Nurse line: "A pharmacy responded — they don't have this medication."
- Aggregate count of NO responses shown at bottom of response list.

### Privacy Boundaries (Pharmacist View)
- Patient name is NEVER visible on pharmacist surfaces.
- Patient phone is visible ONLY when the pharmacist has `phone_perk_granted=True`.
- Privacy decision is made at READ time (not grant time), never cached.

---

## 4. Pharmacist Profiles & Perks

### Registration
- Pharmacist registers with pharmacy_name, pharmacy_address, proof_document, wilaya_codes (≥1).
- Proof document upload is rate-limited per hashed IP and per submitted phone (5 per hour).
- Status is `pending` until admin approval.
- Wilaya codes are comma-separated in DB; legacy NULL = fail-closed (sees no requests).

### Admin-Managed Perks
**Phone Perk** (`phone_perk_granted`):
- Default `False` at creation and approval.
- When True, pharmacist sees patient phone on request cards.
- Toggled by admin via `POST/DELETE /admin/pharmacies/{user_id}/phone-perk`.

**Navigation Perk** (`navigation_perk_granted`):
- Default `False`.
- When True, patient who accepts a YES response sees a directions icon and Google Maps auto-opens on accept.
- Toggled by admin via `POST/DELETE /admin/pharmacies/{user_id}/navigation-perk`.
- Independent from phone perk (granting one does not grant the other).

### Pharmacist Profile Editing
- Wilaya targeting set is editable post-registration via `PUT /me/pharmacist-profile`.
- Any change re-scopes the pharmacist's feed (next 15s poll).

---

## 5. Notifications

### Types
| Type | Trigger | Recipient |
|---|---|---|
| `new_request` | Patient creates request (wilaya-matched) | Matching pharmacists |
| `response_received` | Pharmacist responds YES/NO | Request owner (patient) |
| `acceptance_pending` | Patient accepts a response | Accepted pharmacist + patient |
| `acceptance_cancelled` | Patient cancels acceptance | Previously-accepted pharmacist |
| `fulfillment_confirmed` | Either party confirms fulfilment | Both parties |
| `fulfillment_reversed` | Either party undoes fulfilment | The OTHER party only |
| `request_expired` | Scheduler expires a request | Request owner (patient) |
| `pharmacist_approved` | Admin approves a pharmacist | The pharmacist |
| `pharmacist_rejected` | Admin rejects a pharmacist | The pharmacist |
| `account_suspended` | Admin suspends a user | The user |
| `account_reactivated` | Admin reactivates a user | The user |

### Delivery
- Notifications are persisted in `notifications` table (DB).
- Real-time delivery via SSE stream (`/notifications/stream`).
- REST fallback via `GET /notifications` (returns 200, never 304).
- Cross-tab synchronisation via `BroadcastChannel`.
- SSE connections limited per user (`MAX_SSE_CONNECTIONS_PER_USER`, default 5).
- SSE re-authenticates every `SSE_REVALIDATE_INTERVAL_SECONDS` (45s).
- Unread count cached in Redis.

### Fan-Out Rules
- New request notifications ONLY go to pharmacists whose `wilaya_codes` intersect the request's codes.
- Legacy pharmacists (NULL wilaya_codes) receive nothing (fail-closed).
- Acceptance-pending notifications go to BOTH the accepted pharmacist and the patient.
- Undo-fulfilment notification goes ONLY to the OTHER party (not the actor).
- Notification `created_at` is set via Python `utcnow()` BEFORE flush (never `func.now()` server default for batch inserts).

### Retention
- Read notifications older than 90 days are purged by the scheduler.

---

## 6. Admin Operations

### Pharmacist Moderation
- Admin can approve or reject pending pharmacists.
- Atomic status transition guarded by `WHERE status='pending'`.
- On approval: pharmacist notified + token_version cached-invalidated + dashboard stats cache invalidated.
- On rejection: pharmacist notified + same cache invalidation.

### User Suspension
- Admin can suspend any non-admin user.
- Self-suspension blocked (400).
- Bumps token_version → immediate token invalidation.
- Suspended user notified.
- Reactivation: non-pharmacists → `active`; pharmacists → `pending` (re-moderation required — never auto-approves).

### User Deletion
- Admin can delete patient or pharmacist users.
- Self-deletion blocked (400).
- Admin accounts cannot be deleted via this endpoint (400).
- Preflight endpoint (`GET /admin/users/{id}/delete-impact`) returns counts of cascaded rows + files.
- CASCADE rules: requests, responses, profiles, notifications → CASCADE; audit_logs, login_attempts, system_settings → SET NULL.
- File deletion is best-effort post-commit (never blocks the DB delete).
- Cache invalidation on success.

### System Settings
- Key-value store in `system_settings` table.
- Admin can set/update platform-wide settings.

---

## 7. Search & Feed

### Active Feed (Pharmacist)
- `GET /requests/active` returns paginated active, non-expired requests.
- Scoped by pharmacist's `wilaya_codes` (intersection with request codes).
- Legacy pharmacists with NULL wilaya_codes see nothing (fail-closed).
- Privacy-safe payload: no patient name; phone gated by perk flag.
- No ETag/304 caching (response varies per pharmacist due to phone perk).

### Search
- `GET /requests/search` searches within pharmacist's scoped feed.
- Same wilaya intersection and privacy rules as active feed.

### Patient History
- `GET /my-requests` returns patient's own requests (any status).
- `GET /my-requests/history` returns non-active requests (fulfilled/expired/cancelled).

### Pharmacist History
- `GET /responses/my/history` returns distinct requests pharmacist has responded to.
- Accessible regardless of request's current status.

---

## 8. Analytics

### Pharmacist Analytics
- Dashboard stats: active requests responded to, total responses (YES/NO breakdown), conversion rate.
- Metrics scoped to the authenticated pharmacist's own data.

### Admin Dashboard
- Cached stats (60s TTL): total users, patients, pharmacists, pending pharmacists, active requests, fulfilled requests.

---

## 9. Image & File Handling

### Storage Abstraction
- File operations go through `Storage` protocol (interface: `save`, `open`, `delete`, `exists`, `absolute_path`).
- Current implementation: `LocalStorage` (filesystem under `UPLOAD_DIR`).
- Future: `S3Storage` skeleton exists, ready to wire.
- All file paths are relative keys (portable across backends).
- Path traversal prevention: `_resolve()` resolves symlinks and checks `relative_to(base)`.

### Prescription Images
- Uploaded to `medication_requests/` subdirectory.
- Filename: UUID + original extension.
- EXIF/metadata stripped before storage (privacy).
- Served via authenticated endpoint `/requests/{id}/image`.
- Authorisation scoping:
  - Patient: only own requests.
  - Pharmacist: only requests they responded to OR that are feed-visible AND wilaya-overlapping.
- Retention: auto-deleted from disk after 24h10m (PRESCRIPTION_IMAGE_RETENTION_SECONDS). DB row preserved.
- Image access after retention → 410 Gone.

### Proof Documents (Pharmacist Registration)
- Uploaded during registration (multipart/form-data).
- Retrieved via authenticated admin endpoint.
- Rate-limited per hashed IP + per phone.

### Client-Side Redaction
- Before upload, prescription images are redacted client-side (JavaScript canvas).
- Redaction detects Arabic label zones via OCR (Tesseract.js).
- Multi-word Arabic labels checked before single-token labels (otherwise phrase consumed piecemeal).
- `normalizeArabic` strips whitespace + Unicode punctuation + bidi marks.
- Output: JPEG at quality 0.85, max dimension 2048px (aspect-locked).
- Zone coordinates scaled to match downscaled canvas.
- Auto-confirm when zones detected (skip manual editor); `onRedacted` callback fires with redacted File.

---

## 10. Chifa Feature

- `with_chifa` boolean on medication requests (default False).
- Patient can mark a request as "Chifa" (public health insurance) at creation.
- Pharmacists see a generic "✓ Chifa" badge on the request card.
- The literal boolean is NEVER surfaced on pharmacist UI — only the badge text renders.

---

## 11. Prescription Mode

- Two modes at creation:
  - **"full"** — patient uploads entire prescription photo (default).
  - **"specific"** — patient types a medication name; description required (non-empty after trim).
- Stored as `prescription_mode` column (nullable).
- Legacy rows (pre-feature) are NULL; frontend falls back to `!description.trim()` heuristic.
- Validation: only `"full"`, `"specific"`, or omitted allowed.

---

## 12. Frontend Business Rules

### Route Gating
- Role-based: `RoleRoute` component checks `user.role` against allowed roles.
- Status-gating: `PharmacistStatusGate` inside pharmacist area blocks non-approved pharmacists from feed/detail/responses/analytics routes.
- Pharmacist profile page is reachable at any status (pending pharmacists can land there).

### Request State Machine (Client)
- Frontend `requestStateMachine.ts` mirrors the backend lifecycle:
  - Active → (accept) → PendingFulfillment → (confirm) → Fulfilled
  - Fulfilled → (undo) → Active (cycle cap enforced server-side)

### Cross-Tab State
- `BroadcastChannel` ("pharmy-cross-tab") broadcasts mutation keys.
- After pharmacist profile update: invalidates profile, requests, responses, analytics, notifications on all tabs.
- After patient action: invalidates own requests, notifications.

### SSE for Notifications
- `useNotificationStream` hook opens `/notifications/stream` on mount.
- Reconnects on error with exponential backoff.
- On receiving a new notification event: invalidates `["notifications"]` query cache.

---

## 13. System-Wide Guards

### Maintenance Mode
- When active, all state-mutating endpoints return 503.
- Gated by `require_not_under_maintenance` dependency.
- Read-only endpoints (image serving, feed listing) remain accessible.
- Set via admin `POST /maintenance/enable` with MAINTENANCE_SECRET.

### Rate Limiting Summary
| Limit | Scope | Window | Max | Response |
|---|---|---|---|---|
| Login IP failures | Per hashed IP | 5 min | 10 | 429 |
| Login phone failures | Per phone | 5 min | 5 | 429 → 423 |
| Active requests | Per patient | — | 5 | 409 |
| Upload rate | Per patient | 1 hour | 20 | 429 |
| Pharmacist reg upload | Per hashed IP + per phone | 1 hour | 5 | 429 |
| SSE connections | Per user | — | 5 | 429 |

### Database CASCADE Rules (User Deletion)
- `medication_requests.patient_id` → CASCADE
- `pharmacist_profiles.user_id` → CASCADE
- `pharmacy_responses.pharmacist_id` → CASCADE
- `notifications.user_id` → CASCADE
- `audit_logs.actor_user_id` → SET NULL
- `login_attempts.user_id` → SET NULL
- `system_settings.updated_by` → SET NULL
- `medication_requests.accepted_response_id` / `fulfilled_by_response_id` → SET NULL

---

## 14. Monitoring & Observability

### Business Metrics (Prometheus)
- `medication_requests_created_total{status}` — request creation (active/extended)
- `pharmacy_responses_total{response_status}` — YES/NO responses
- `notification_sent_total{provider,status}` — notification delivery
- `uploads_total{type,status}` — file upload success/failure
- `sse_active_connections` — gauge of open SSE streams

### Alerts
| Rule | Condition | Severity |
|---|---|---|
| High latency | p99 > 2s for 5m | Warning |
| Error rate | 5xx > 5% for 5m | Critical |
| Database errors | > 0 errors for 5m | Critical |
| Redis down | Connection refused | Warning |
| Restart detected | `up` metric resets | Critical |

---

## 15. Data Retention

| Data | Retention |
|---|---|
| Login attempts | 30 days (configurable) |
| Read notifications | 90 days (configurable) |
| Prescription images (on disk) | 24h10m (file only; DB row preserved) |
| Upload attempt records | 24 hours |
| Scheduler cleanup interval | Daily (configurable) |

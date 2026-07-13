# pharmy — engineering notes for future agents

> Living document. Update whenever a debug session reveals a non-obvious invariant.

## Database

- **Production-ish DB is Postgres at `localhost:8090`** (see `backend/.env`). SQLite in-memory is used for tests only — model changes that pass tests can still break the live DB if a migration is missing.
- **Always run `alembic upgrade head` after pulling** any change that touches `backend/app/models/` or `backend/alembic/versions/`. The dev server does NOT auto-migrate. Schema drift = silent 500s at runtime with `psycopg.errors.UndefinedColumn`.
- Migration files live in `backend/alembic/versions/`. Use generic Alembic patterns (`op.add_column` with `server_default=sa.false()` for new non-null booleans on existing tables).

## Notifications (`created_at` timestamps)

- **Never rely on `func.now()` server defaults for `created_at` on rows that get fan-out inserts in the same transaction.** PostgreSQL's `transaction_timestamp()` returns the *transaction start* time, not the row-insert time. Symptom: every notification in one batch shares the same `created_at`, and the front-end shows "2h ago" for freshly created items.
- The fix is in `MedicationRequestService.notify_user` / `PharmacyResponseService.respond_to_request` / `MedicationRequestService.create_request`: assign `notif.created_at = utcnow()` *before* the flush. Pattern lives at `backend/app/services/notification_service.py:84-89`.
- Frontend type: `NotificationRead.created_at: string | null` (NOT always-present — see the legacy `get_initial_admin` path). Render guards: `n.created_at ? formatRelative(n.created_at) : "—"`.

## `/notifications` ETag behaviour

- **`/notifications` MUST return 200 with a fresh array on every call — no `check_304`/`tag_response`.** Axios uses `validateStatus: s => s >= 200 && s < 300`; a `304 Not Modified` triggers an exception, which React Query interprets as `isError: true` and the UI shows an error instead of the cached notifications.
- Decision: simpler than fixing the axios client, and `/notifications` content is small + already invalidates via SSE + cross-tab bus.

## Chifa ("cart chifa") feature

- Backend: `medication_requests.with_chifa` is `BOOLEAN NOT NULL DEFAULT FALSE`. Model: `backend/app/models/medication_request.py`. Migration: `i8j9k0l1m2n3_add_with_chifa_to_medication_requests.py`.
- Router signature: `with_chifa: bool = Form(False)` — defaulted to False so unauthenticated/external clients don't 422. Frontend always sends the explicit value.
- Privacy boundary: pharmacists see only a generic "✓ Chifa" badge. The literal boolean is never surfaced on pharmacist UI; only the "Avec Chifa" / "Sans Chifa" labels render on patient-facing cards (`request-card.tsx`).
- Form UI uses chip-radio pattern (`role="radiogroup"` with `aria-selected`) rather than native `<input type="radio">`, to match the existing tab-strip visual language.

## Prescription mode (Ordonnance complète / Médicament spécifié)

- Two-mode picker on the patient new-request form: "Ordonnance complète" (default) — patient uploads a photo, no description needed; "Médicament spécifié" — patient types a medication name (description required, non-empty after trim).
- Backend: `medication_requests.prescription_mode` is `String(16) NULL` (nullable, no default). Model: `backend/app/models/medication_request.py`. Migration: `l1m2n3o4p5q6_add_prescription_mode_to_medication_requests.py` (down-revises `7a8b9c0d1e2f`).
- Router validates the value early: only `"full"`, `"specific"`, or omitted (NULL) are accepted; anything else returns 422. Frontend always sends the explicit value via the form.
- **Legacy rows**: pre-feature rows are NULL. The frontend (`@/lib/prescription`) prefers the persisted `prescription_mode` field, falls back to the description-presence heuristic (`!description.trim()`) for NULL.
- Wire field shape differs by surface: patient-side DTOs use snake_case `prescription_mode`; pharmacist UI views use camelCase `prescriptionMode`. The shared `isFullPrescription` helper accepts both.
- UI: chip-radio pattern (same as Chifa). When the patient picks "Médicament spécifié", the description `<Textarea>` reveals via `animate-fade-in`. On submit, the form sends the mode explicitly.
- Rendering: the chip is "📄 Full prescription" (teal) or no chip + typed description for "specific" mode. Both patient and pharmacist surfaces use the same shared helper.

## Phone-disclosure perk

- **`phone_perk_granted` on `pharmacist_profiles`** is the per-pharmacy boolean flag. Default `False`. Admins toggle via `POST/DELETE /admin/pharmacies/{user_id}/phone-perk`.
- **Privacy boundary enforced at READ time**, not at grant/revoke time. The service layer helper `_patient_for_pharmacist()` checks the flag once per request and selects `UserPublic` (no phone) or `UserWithPhoneRead` (phone) — never caching the decision.
- **`/requests/active` and `/requests/search` MUST NOT use ETag/304 caching** because the response payload varies per-pharmacist (phone vs no phone). Returning a stale cached response could leak phone data.
- **`phone` column on `users`** is nullable with no server_default. NULL for pre-feature rows and non-patient accounts. No patient phone editing form exists yet.
- **Frontend `PharmacistRequestView`** carries `patientPhone: string | null` but NO `patientName` — patient identity is intentionally absent from all pharmacist surfaces. The `toPharmacistRequestView` mapper reads the `patient` discriminator (`UserPublic | UserWithPhoneRead`) from the backend DTO. When `"phone" in patient` is false (perk off), `patientPhone` is `null`. Patient name is stripped at both the schema level (`UserPublic` has no `name` field) and the mapper level.
- **`server_default=func.false()` on model columns requires `default=False` too** — SQLite (used in tests) has no `false()` function; the Python-level `default=False` provides the value for ORM-based table creation.
- **Admin nav** includes "Pharmacies" at `/admin/pharmacies` with a table, perk filter, and grant/revoke toggle buttons.

## Tests

- Backend: `cd backend && python -m pytest tests/ -v`. Uses SQLite in-memory + new tables per test. 3 Postgres-only tests are skipped on SQLite (`test_token_version_monotonic.py`'s three cases).
- Frontend: `cd frontend && npx vitest run`. Vitest config lives in `vitest.config.ts`.
- TypeScript: `npx tsc --noEmit` from `frontend/`.

## Media loading (prescription image / proof document)

- **No axios timeout on the image blob fetch.** `fetchBlobUrl` in `frontend/src/api/media.ts` passes `timeout: 0` to axios, overriding the global 20s default. Phone-camera prescription photos can be 5–10 MB; on mobile 4G through ngrok's free-tier tunnel, a single transfer regularly exceeds 20s. Disabling the cap lets the image stream as long as the network allows. All non-media requests (login, JSON CRUD, health probes) keep the standard 20s budget — DON'T add a global cap or change this only for media.
- **Affected surfaces**: BOTH patient and pharmacist. The same `PrescriptionImage` → `useObjectUrl` → `fetchBlobUrl` path is used to re-view any request by id. The patient sees this on the request detail page (after a pharmacy has been notified), the pharmacist sees it on the feed detail and the request detail.
- **Retry UX**: the `useObjectUrl` hook returns a `retry()` function. The error state in `PrescriptionImage` renders a Retry button. Don't remove the Retry button — the user-facing error path on slow links depends on it.
- **Error classification**: `useObjectUrl` classifies errors as `timeout` / `network` / `http` / `unknown`. The UI only differentiates `timeout` (friendlier copy) from the rest; 4xx/5xx fall through to the generic image-error string. The status is preserved in `httpStatus` for diagnostics.

## Client-side PII redaction (prescription upload)

- **Redacted output is JPEG, not PNG.** `redactToBlob` in `frontend/src/lib/prescriptionRedaction.ts` outputs `image/jpeg` at quality 0.85 by default (configurable). Phone-camera prescription photos are already JPEGs; re-encoding as PNG balloons the file 3–8x and trips the 10 MB `MAX_IMAGE_BYTES` cap, blocking submission. The previous PNG behaviour produced 10–15 MB outputs from 2–3 MB inputs and broke the upload for every user on a phone camera.
- **Output is downscaled to maxDim=2048 px on the longest edge** (aspect-locked, never upscaled). 2048 px is print-quality and keeps prescription text fully legible. A 4032×3024 source becomes 2048×1536.
- **Zone coordinates are scaled by the same factor** so the black redaction band lands on the correct pixels in the output canvas (otherwise the band would shift after downscaling).
- **JPEG gets a white background** to prevent any future transparent pixels from rendering as a black halo (JPEG has no alpha).
- **Caller uses the returned `mime` + dimensions** to name the output file with the right extension (`prescription-redacted.jpg` vs `.png`) — see `useRedactPrescription.ts`.
- **Test setup polyfills (`frontend/src/test/setup.ts`)** — jsdom lacks `ResizeObserver` and `Element.prototype.scrollIntoView`, both of which `cmdk` (the Command palette behind `WilayaMultiSelect`) calls at mount. They are no-op-mocked in the setup file; do NOT remove those stubs or every test that renders the Wilaya selector (and any future cmdk component) fails with `ResizeObserver is not defined` / `i.scrollIntoView is not a function`.
- **cmdk renders `Command.Input` as `role="combobox"` with `type="text"`** (it omits `"type"` from its props), and its accessible name is computed from an internal `aria-labelledby`, NOT our `aria-label`. So in tests, target the search field via `getByPlaceholderText(/search by wilaya/i)`, not `getByRole("searchbox")` or `getByRole("combobox", { name: ... })`.

## Patient-fulfilled loop (Phase 17 extended)

- **Either party can confirm fulfilment.** `POST /requests/{id}/confirm-fulfillment` accepts the responding pharmacist OR the patient who owns the request. Auth check (403) runs BEFORE the status check (409) so an unauthorized caller never sees a "already fulfilled" reveal. The owning patient with an active (no accepted response) request falls through to the status check and gets the correct 409 "patient has not accepted a response yet" message.
- **Either party can also undo fulfilment.** `POST /requests/{id}/undo-fulfillment` is the symmetric endpoint: the responding pharmacist OR the patient calls it; status goes `fulfilled → active`; `accepted_response_id` + `fulfilled_at` + `fulfilled_by_response_id` are cleared. The cycle counter is preserved across undos.
- **Cycle cap of 2 confirms per request.** The `medication_requests.fulfillment_cycles` column (Int, default 0) is bumped by 1 on every successful confirm. The atomic UPDATE is guarded by `fulfillment_cycles < 2`, so the 3rd confirm attempt returns 0 rows and the service surfaces a 409 with detail "This request has reached the maximum of 2 confirmation cycles." Undo doesn't decrement — so a request that's been confirmed twice cannot be re-confirmed a third time even after both undos.
- **Only the OTHER party gets the undo notification.** The actor (who clicked undo) does NOT get a notification; the OTHER party gets a `fulfillment_reversed` notification so they're not surprised by a re-opened request. (See `medication_request_service.undo_fulfillment`.)
- **Race-safe atomic transition.** `mark_confirmed_fulfillment_atomic` and `clear_fulfillment_atomic` both use atomic `UPDATE ... WHERE id = :rid AND status = ?` — a concurrent confirm/undo from the other party will lose the race and get 0 rows, not silently overwrite.
- **Refresh-after-update pattern**: after the SQL UPDATE, the service calls `self.db.expire(request)` then `self.repo.get_by_id(str(request.id))` so the returned ORM object reflects the new column values (the ORM identity map otherwise returns the in-memory object with the pre-UPDATE values, which would leak the wrong `fulfillment_cycles` into the response payload and the audit log).
- **Migration**: `m2n3o4p5q6r7_add_fulfillment_cycles_to_medication_requests.py` (down-revises `l1m2n3o4p5q6`).

## NO-response identity anonymisation

- **Pharmacy identity (name + address) is ONLY revealed for YES responses** on the patient request detail page. NO responses (`response_status == "NO"`) carry `pharmacy_name: None` and `pharmacy_address: None` in the DTO. The backend gates at `PharmacyResponseService.get_request_responses` (`backend/app/services/pharmacy_response_service.py`). The frontend component `request-responses.tsx` further gates its `response-pharmacy-block` on `available` (which is `response_status === "YES"`).
- **NO rows show an anonymised line** — "A pharmacy responded — they don't have this medication" — instead of the pharmacy name + address block. An aggregate pill `"{N} pharmacies can't fulfil this"` renders at the bottom of the response list (only when N > 0). Both are i18n keys `patient.detail.noResponseAnonymized` and `patient.detail.cannotFulfillCount`.
- **No DB migration needed** — the count is derived at read time (`sum(1 for r in rows if r.response_status == "NO")`). The schema `PatientResponseItem` keeps `pharmacy_name` and `pharmacy_address` as nullable fields for wire stability; backend nulls them out on NO rows.
- **Only the patient's own request detail page** is affected. Pharmacist analytics (`no_responses` for their own stats) is unchanged because that query counts by `(pharmacist_id, "NO")` on the pharmacist's own rows.

## Dev server

- Backend: `cd backend && uvicorn app.main:app --reload` (port 8000). Logs structured JSON via `app/request_logging.py` middleware; the app prints `application started` once it has finished migration discovery.
- Frontend: `cd frontend && npm run dev` (port 3000).
- CORS allows `http://localhost:3000` calling `http://localhost:8000/api/*`. Frontend axios base URL is `/api` (proxied via Vite).

## Phase F9.1 — Production Monitoring Stack (delivered)

The following represents the Phase F9.1 monitoring architecture for future agents
to understand the metric-surface invariants.

### Metrics / Prometheus

- **`METRICS_ENABLED=true`** (default) in `backend/app/core/config.py`. When
  false, `/metrics` returns 404; counters are no-ops.
- **All metric definitions** live in `backend/app/core/metrics.py` under a
  dedicated `REGISTRY` (`CollectorRegistry`). Never use the global default
  registry — the test harness tears the global registry between tests and would
  lose metrics.
- **Metric families** (10 total):
  - HTTP: `http_requests_total`, `http_request_duration_seconds`, `http_request_errors_total`
    (emitted by `middleware/metrics.py` — wired between `APIVersionPassthrough` and
    `RequestLoggingMiddleware` in `main.py`)
  - Business: `medication_requests_created_total{status}`,
    `pharmacy_responses_total{response_status}`,
    `notification_sent_total{provider,status}`,
    `sse_active_connections` (gauge),
    `uploads_total{type,status}`
  - DB: `database_query_duration_seconds{operation,table}`,
    `database_query_errors_total{operation,table}` (SQLAlchemy event listeners in
    `session.py`, `instrument_engine()` called at import time)
  - Redis: `redis_operations_total{operation,status}` (every public method of
    `cache_service.py`)
  - Legacy: `rate_limit_rejections_total`, `http_429_total`, `scheduler_runs_total`,
    `scheduler_failures_total`, `scheduler_last_run_seconds`
- **All business instrumentation is `try/except`-guarded** — a metrics failure
  never breaks the request. The guard catches `Exception` and does nothing.
- **`/metrics` is on the same port as the API (8000)** — Prometheus scrapes
  `backend:8000/metrics` every 15s. `METRICS_PORT=9090` is documentary only.
  No separate listener.
- **SSE gauge** (`sse_active_connections`): incremented on connect in the
  `/notifications/stream` handler; decremented in `finally` so it's not leaked
  on disconnect/error.

### Infrastructure monitoring config

| File | Purpose |
|---|---|
| `infra/monitoring/prometheus/prometheus.yml` | Scrape 2 jobs (backend + prometheus), 15s, alertmanager ref |
| `infra/monitoring/prometheus/alerts.yml` | 5 rules: latency (warn), errors (crit), DB (crit), Redis (warn), restarts (crit) |
| `infra/monitoring/alertmanager/alertmanager.yml` | Single route → `${ALERT_WEBHOOK_URL}`, inhibit DB-down→noise |
| `infra/monitoring/grafana/provisioning/datasources/datasource.yml` | Prometheus → `http://prometheus:9090` |
| `infra/monitoring/grafana/provisioning/dashboards/dashboards.yml` | Auto-loads `pharmy-production.json` |
| `infra/monitoring/grafana/dashboards/pharmy-production.json` | 24 panels, 6 rows (API, DB, Redis, Notifications, Business, Infra), 30s refresh |

### Docker Compose (monitoring services in `docker-compose.production.yml`)

- **prometheus** (v2.55.1): 512M RAM, 15d retention, `--no-new-privileges`, helm check, named volume
- **alertmanager** (v0.27.0): 128M RAM, `--no-new-privileges`, helm check, named volume
- **grafana** (11.3.0): 256M RAM, `--no-new-privileges`, `depends_on: prometheus: healthy`, provisioning mounts, named volume
- **Backend env**: `METRICS_ENABLED: ${METRICS_ENABLED:-true}`, `METRICS_PORT: ${METRICS_PORT:-9090}`

### Documentation

- `docs/OPERATIONS_MONITORING.md` — full guide: architecture diagram, metric catalogue, PromQL examples, alert table, Grafana usage, adding a new metric, troubleshooting.
- `FINAL_PRODUCTION_CHECKLIST.md` Monitoring section updated with Grafana + business metrics verification.

### Key invariants

- **Metric failure never breaks business logic** — try/except around every `.inc()` call.
- **`instrument_engine()` is idempotent** — attaching the SQLAlchemy listener twice
  double-counts. The function checks `hasattr(engine, "_pharmy_instrumented")` and
  short-circuits.
- **No test changes needed** — the `METRICS_ENABLED` default is `True`; test conftest
  does not override it. Metrics accumulator cells exist in Redis fixture but are never
  asserted (counters are best-effort).
- **Prometheus target port is 8000**, not 9090 — the FastAPI app has only one listener.
  If a future deploy needs a separate metrics listener, add a second ASGI app in
  `mount_metrics()`.

## Phone authentication (migrated from email)

- **Login key is `phone` for ALL roles** (patient, pharmacist, admin). The `users.email` column was dropped in migration `k0l1m2n3o4p5`. The `users.phone` column is `NOT NULL UNIQUE INDEX` with format `0XXXXXXXXX` (10 digits, leading 0).
- **Format `0XXXXXXXXX`**: regex `^0\d{9}$`. First digit is `0`, then 9 more digits. PostgreSQL CHECK constraint syntax uses `~` operator (Postgres-only). SQLite tests use a `@validates("phone")` model-level validator instead.
- **Test helper `make_phone()`** uses prefix `"090000"` (6 chars) + `:04d` counter = 10 chars. Do not shorten or lengthen the prefix — must produce exactly 10-digit strings.
- **`login_attempts.email` → `login_attempts.identifier`** — the column was renamed in migration, all repo/service references use `identifier`.
- **Existing non-admin users backfilled with `0990000xxx`** synthetic phones (local reserved range). Admin seed uses `0990000999`.
- **`create_admin.py` takes `--phone`** instead of `--email`. Default admin phone is `0990000999`.
- **Frontend `User` type has `phone` instead of `email`**. `UserPublic` has no email/phone. `UserWithPhoneRead` has `phone: string | null`.
- **Admin types (`PendingPharmacist`, `AdminUserListItem`, `AdminUserDetail`, `PharmacyAdmin`) all carry `phone` instead of `email`**.
- **Login forms use `<Input type="tel">`** with `Phone` icon instead of `Mail`. Validation uses `/^0\d{9}$/` regex.
- **I18n keys:** `auth.login.phoneLabel`, `auth.register.phoneLabel`, `auth.registerPharmacist.phoneLabel`, `auth.validation.phoneRequired`, `auth.validation.phoneInvalid`. All `emailLabel`/`emailPlaceholder`/`emailRequired`/`emailInvalid` keys have been replaced.
- **`/requests/active` and `/requests/search` MUST NOT use ETag/304 caching** (unchanged — this invariant is about the phone-perk feature, not the auth migration).
- **Postgres CHECK constraint** on `users.phone` was updated in migration `346a325edd10` from `^\+?[1-9]\d{6,14}$` to `^0\d{9}$`. Always run `alembic upgrade head` after pulling.

## Wilaya targeting (Algeria 2026 list)

- **Source of truth**: `backend/app/core/algeria.py` (69 wilayas, codes 01–69 with `region: int` 1-7). The same list is exposed at the public `GET /meta/wilayas` endpoint and consumed by the frontend via `useWilayas()` (24h `sessionStorage` cache). There are NO duplicate hardcoded wilaya arrays anywhere else — the only out-of-band copy is the test mock in `frontend/src/components/ui/wilaya-multi-select.test.tsx`, which must be kept in sync if names change.
- **Names are plain ASCII** (no accents): `Setif`, `Bejaia`, `Medea`, `Naama`, `Ain Defla`, `Ain Temouchent`, `Bechar`, `Beni Abbes`, `Saida`, `Boumerdes`, `Tebessa`, `Ghardaia`, `Sidi Bel Abbes`, `Bordj Bou Arreridj`, `Bou Saada`, `Ain Oussara`. Apostrophes ARE preserved (`El M'Ghair`, `M'Sila`) and capitalisation is preserved; only diacritics were stripped. This is so the cmdk search in the Wilaya multi-select matches user input without accent-folding logic — users type `setif` and it matches `Setif`. Do NOT re-introduce accented names; if you do, search-by-ASCII-typing breaks.
- **Frontend cache invalidation**: `useWilayas()` in `frontend/src/lib/algeria.ts` caches the wilaya payload in `sessionStorage` under a versioned key (`STORAGE_KEY`, currently `pharmy.wilayas.v2`) with a 24h TTL. **The TTL alone is too coarse to detect a content change** — if you change the canonical list (names, additions, structure), you MUST bump `STORAGE_KEY` (v2 → v3) and add the old key to `PREVIOUS_CACHE_KEYS` so `readCache` evicts the stale entry. Without this, every browser that loaded the list in the last 24h keeps showing the OLD names even after a server restart — restarting the dev server does NOT clear `sessionStorage`. Symptom: "the popover still shows accented names" right after a name migration. The current `PREVIOUS_CACHE_KEYS` list is `["pharmy.wilayas.v1"]` — the previous version's key, evicted on read so any stale payload from before the current `pharmy.wilayas.v2` key is purged.
- **Storage format**: comma-separated string wrapped in leading + trailing commas (e.g. `,19,06,`) so the SQL `LIKE '%,code,%'` predicate is off-by-one safe. Legacy pre-feature rows are NULL/empty (fail-closed).
- **Matching algorithm**: set intersection. A request is visible to a pharmacist iff the request's `wilaya_codes` and the pharmacist's `wilaya_codes` share at least one code. Implemented in `_apply_wilaya_filter()` in `medication_request_repository.py` and used by both `list_active` and `search_requests`.
- **Patient must pick ≥1 wilaya** at request creation (`create_request` raises 422 otherwise). The notification fan-out only notifies pharmacists whose wilaya_codes intersect the new request's.
- **Pharmacist must pick ≥1 wilaya** at registration (`pharmacist_registration_service._validate_wilaya_codes`). A legacy pharmacist (NULL `wilaya_codes`) sees NO requests until they re-save their profile with wilaya codes — fail-closed by design.
- **Migration**: `61726f65d295` added `wilaya_codes` columns to `pharmacist_profiles` (NULL-able) and `medication_requests` (NOT NULL default `''`).
- **Frontend chip multi-select**: `frontend/src/components/ui/wilaya-multi-select.tsx` (combobox + popover, search, keyboard nav, ARIA listbox).
- **Popover positioning**: `createPortal` to `document.body` with `position: fixed` + `getBoundingClientRect()` + flip-on-overflow. The `position` effect re-runs on scroll/resize. Escape close uses a global `keydown` listener (not React event bubbling, which doesn't work across portal boundaries). Outside-click close uses a capture-phase `mousedown` listener checking both `triggerRef` and `popoverRef`.
- **Always run `alembic upgrade head` after pulling** any change that touches the wilaya columns or `/meta/wilayas`.

## Default wilaya preference (profile feature)

- **Two storage homes by design**: the patient's single default wilaya lives on `users.default_wilaya_code` (nullable `String(2)`; NULL = no preference → create-request form stays empty). The pharmacist's multi-wilaya targeting set lives on the existing `pharmacist_profiles.wilaya_codes` (CSV, unchanged) — there is NO separate "pharmacist default wilaya" field; the targeting set IS the default filter.
- **Migration**: `7a8b9c0d1e2f` added only `users.default_wilaya_code`. The pharmacist side needed NO migration — `wilaya_codes` already existed; the feature just made it editable post-registration.
- **Endpoints** are scoped and role-separated, NOT a unified `/me/profile`: `GET/PUT /me/patient-profile` (patient role) and `GET/PUT /me/pharmacist-profile` (approved-pharmacist role). They return ONLY the wilaya fields. Identity (name/phone/status) still flows through the existing auth bootstrap (`resolveCurrentUser.ts`); these endpoints do NOT replace `/auth/me`. All four return `Cache-Control: no-store` — profile data is user-specific and must never be cached like the public wilaya list.
- **Validation is centralised** in `app.core.algeria`: patient PUT uses `is_valid_wilaya_code` (single code); pharmacist PUT uses `normalise_wilaya_codes` (≥1, ≤30, dedupes + sorts). No duplicated validation.
- **Pharmacist feed needs NO UI change**: `_viewer_wilaya_codes` in `medication_request_service.py` already reads `pharmacist_profiles.wilaya_codes` as the server-side filter. Editing the targeting set in the Profile page re-scopes the feed on the next refetch (15s poll) — no temporary-override concept exists by design.
- **Pending pharmacists** can't reach `/me/pharmacist-profile` — the auth layer rejects non-approved pharmacists at `/auth/login` with a uniform 401 (deliberate, to prevent status enumeration). The endpoint-level `get_current_approved_pharmacist` guard is defense-in-depth.
- **Frontend preselect** in `CreateRequestForm.tsx` is a one-shot: a `userTouchedWilaya` ref guards a `useEffect` that sets `wilaya_codes` to `[default_wilaya_code]` only when the profile loads, the field is still empty, AND the user hasn't touched it. Once the user edits the field, the preselect never fires again. No saved default → field stays empty (current behaviour preserved).
- **Cross-tab invalidation**: the pharmacist profile mutation broadcasts `keys.profile.all`, `keys.requests.all`, `keys.responses.pharmacistHistory()`, `keys.analytics.pharmacist()`, `keys.notifications.all` via the cross-tab bus — because changing the targeting set re-scopes the pharmacist's whole view.

## Phase F6.5 QA remediation invariants

### Maintenance-mode gate on the fulfilment lifecycle
- **`POST /requests/{id}/confirm-fulfillment` and `/undo-fulfillment` MUST use `require_not_under_maintenance`**, NOT bare `get_current_user`. These are state-mutating write operations (status flip, `fulfillment_cycles` bump, notifications) reachable by either party. The "either party can confirm/undo" design is expressed by depending on `require_not_under_maintenance` and letting the service do the role-agnostic owner-or-accepted check. A bare `get_current_user` here bypasses maintenance mode for the most sensitive transaction in the system. `GET /requests/{id}/image` correctly stays on `get_current_user` (read-only, no maintenance gate needed).
- **`POST /responses/by-request/{id}/cancel-my-response` MUST use `require_pharmacist_write`** (not `get_current_approved_pharmacist`) so the maintenance gate applies, matching `respond_to_request`.

### Auth-before-status ordering (state-leak prevention)
- **Both `confirm_fulfillment` and `undo_fulfillment` MUST run the authorization check BEFORE the status check.** The status-check 409s carry lifecycle detail ("active" / "pending_fulfillment" / "cancelled") that must NOT be revealed to an unauthorized caller. Pattern: existence (404) → authorization (403) → status (409). `undo_fulfillment` previously had these reversed; the regression test `test_undo_auth_runs_before_status_check_no_state_leak` pins the order.

### Pharmacist image scope (privacy)
- **`get_request_image_path` scopes the pharmacist to requests they may legitimately see.** An approved pharmacist may view a request's prescription image ONLY if (a) they have a `pharmacy_responses` row on it (history path — any status/wilaya), OR (b) the request is `active`/`pending_fulfillment` AND the pharmacist's `wilaya_codes` overlap the request's. Previously any approved pharmacist could fetch ANY request's image by UUID, defeating the wilaya-scoped feed. Out-of-scope returns 404 (not 403) to hide existence. Regression tests in `test_security.py::test_pharmacist_cannot_view_image_of_out_of_scope_request`.

### Registration race (TOCTOU)
- **`register_user` catches `IntegrityError` on commit and returns 409**, not 500. Two concurrent registrations with the same phone both pass the pre-check SELECT and collide on the UNIQUE index at commit. This mirrors `pharmacy_response_service.respond_to_request`'s IntegrityError guard.

### Atomic token-version bump
- **`UserRepository.increment_token_version` uses an atomic `UPDATE ... SET token_version = (token_version OR 0) + 1`** (with `RETURNING`), NOT a Python read-modify-write. The Postgres monotonic trigger (`c5d6e7f8a9b0`) only guards against *decreases*; without the atomic increment two concurrent logout-all calls could both read v=5 and both write v=6, losing one increment.

### Dashboard count reconciliation (pending_fulfillment)
- **`count_expired` MUST include stale `pending_fulfillment` rows past their deadline.** `count_active_unexpired` excludes them via `expires_at > now`; if `count_expired` didn't include them too, the buckets wouldn't sum to total between scheduler ticks (a pending_fulfillment request counted by NEITHER bucket). The scheduler eventually expires these rows (by design — see the repo docstring), but the read-side counts must stay consistent in the interim. Regression: `test_repository_pagination.py::TestCountBucketsReconcile`.

### Deleted FK columns indexed
- **`medication_requests.accepted_response_id` and `fulfilled_by_response_id` are indexed** (migration `n3o4p5q6r7s8` + `index=True` on the model). Both are FK→`pharmacy_responses.id` with `ON DELETE SET NULL`; without an index every response delete is a full-table-scan + lock-escalation risk on `medication_requests`.

### `AdminUserDetail` no longer carries `license_number`
- **The `license_number` field was removed from `UserAdminDetailRead` / `AdminUserDetail`.** It was never a real license number — it carried the internal `proof_document_path` (an on-disk storage path), leaking layout and rendering a file path as "License #". The admin detail page has a separate "Document / Proof" section that loads the document via the proper authenticated endpoint.

### Frontend: pharmacist profile query gated on approval
- **`usePharmacistProfile(role, status)` is enabled only when `role === "pharmacist" && status === "approved"`.** Routing deliberately keeps `/pharmacist/profile` reachable for pending/suspended pharmacists (so they have somewhere to land), but the endpoint 403s for non-approved pharmacists — without the status gate the page fires a doomed 403 query on every mount.

### Frontend: don't read the React Query cache inside `queryFn`
- **`useMyResponseFor` always calls `responsesApi.myResponse(requestId)`; it does NOT short-circuit to `queryClient.getQueryData` inside `queryFn`.** Reading the cache inside `queryFn` defeated the `refetchInterval: 15_000` entirely — the network call never ran once any value (including `null`) was cached, so a response made in another tab/device never showed up. React Query already serves the cached value instantly; the queryFn must do real I/O.

### Frontend: hook cleanup invariants
- **`useCountdownExpiry` resets `firedRef.current = false` at the top of the effect.** Without this, after a request is extended (new `expiresAt`), `firedRef` stays `true` from the old deadline and `onExpire` never fires when the new deadline crosses — the auto-refresh-on-expiry silently dies.
- **`useCreateRequest` keeps the cancel handle on a `useRef`, not a `let` in the hook body.** A plain `let` resets to `null` on every render, so the Cancel button (capturing an earlier render's `cancel()`) would close over a stale `null` after `isSubmitting` flips and fail to abort the upload.
- **`<PrescriptionImage>` in BOTH detail pages has `key={request.id}`** so the blob-URL lifecycle is bound to the request identity. Without it, navigating A→list→B reuses the component instance and can briefly render a revoked blob URL as a broken image.
- **`NotificationBell.handleMarkOne` passes `onSettled: () => pendingRef.current.delete(id)`** so a failed mark-read can be retried. Without cleanup the pending set grows unbounded and locks out retries.


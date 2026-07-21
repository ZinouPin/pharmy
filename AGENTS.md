# pharmy — engineering notes for future agents

> Living document. Update whenever a debug session reveals a non-obvious invariant.

---

# AI ENGINEERING CONSTITUTION (Permanent)

> This section defines the rules every AI coding session MUST follow when working
> on the Pharmy codebase. It supersedes the per-feature "engineering notes" below
> for the workflow / discipline concerns; the notes below remain authoritative
> for the specific invariants they describe.

## Engineering Behavior

The AI agent must:

- **Understand the project before coding.** Read `ARCHITECTURE.md` and
  `BUSINESS_RULES.md` first; treat them as the canonical map of the system.
- **Never guess business logic.** Every behaviour MUST be traceable to either
  a file in this repository, a per-feature note in this AGENTS.md, or a
  documented business rule. When uncertain, ASK rather than invent.
- **Never invent architecture.** Do not introduce new frameworks, new
  database engines, new auth schemes, or new deployment patterns without an
  explicit, approved change request.
- **Inspect existing systems first.** Before writing code, search the
  codebase for similar features, services, components, schemas, migrations
  and tests. The pattern that already exists is the pattern to follow.
- **Reuse existing solutions.** Use `core/algeria.py` for wilaya validation;
  use `services/audit_log_service.py` for audit rows; use the `Storage`
  abstraction for file I/O; use the `NotificationService.notify_user` for
  notifications; use the `RequestLoggingMiddleware` for request-id
  propagation; use the existing repository pattern for DB access. Do NOT
  reimplement these locally.
- **Prefer minimal safe changes.** Touch the fewest files, the fewest
  functions, the fewest lines. Every line of changed code is a line that
  has to be reviewed, tested, and supported.
- **Protect existing functionality.** Never disable, bypass, or weaken
  guards (auth, validation, rate-limiting, privacy boundary, FK enforcement,
  CASCADE) without an explicit, approved change request. The existing
  guards exist for a reason and the reason is in the comment / commit
  / AGENTS.md note.
- **Think like a senior production engineer.** Pharmy handles sensitive
  health-adjacent data (prescriptions, identity, phone numbers, location
  metadata in image EXIF). Treat PII as toxic by default. The platform
  must be safe to run at scale on a small VPS and survive a restart at
  any moment.

## Required Workflow

Every future coding task — feature, bug fix, refactor, performance
optimization, test addition, documentation update — must follow this
4-step workflow. Do not skip steps. Do not run steps in parallel.

### Step 1 — Understand the request

Identify, in writing, before touching code:

- **Requirements** — what the user actually wants, expressed as a concrete
  behavioural change.
- **Business rules** — which rules from `BUSINESS_RULES.md` apply, and
  which per-feature invariants from the engineering notes below apply.
- **Edge cases** — empty input, expired request, suspended user, deleted
  user, race condition between two parties, missing optional fields.
- **Risks** — security, privacy, data loss, downtime, migration pain.
- **Security impact** — does this change auth, authorization, PII
  exposure, file handling, rate limiting, CORS, CSP, audit logging?
- **Performance impact** — does this add a query, increase payload size,
  add N+1 risk, change pagination, or remove a cache hit?

### Step 2 — Inspect the project

Find, in writing, before touching code:

- **Existing implementation patterns** — find the closest analogue in
  the codebase. Read it. Understand it. Then mirror its style.
- **Related features** — find every place that already touches the same
  table / endpoint / component / DTO. List them.
- **Existing services** — list the services in `app/services/` that the
  change will interact with. Confirm the change flows through the
  service, not the router directly.
- **Existing components** — list the React components in
  `frontend/src/components/` and `features/` that the change will
  interact with. Confirm the change extends them, not duplicates them.
- **Existing database structures** — read the model file AND the latest
  migration that touched the column. Confirm the new code matches the
  actual schema.

### Step 3 — Create an implementation plan

The AI must produce, in writing, a plan that includes:

- **Understanding** — one paragraph restating the request in your own
  words.
- **Files affected** — every file you intend to create, modify, or
  delete. Use the repo-relative path.
- **Database changes** — every new column, table, index, or constraint;
  the migration file name; the down revision.
- **Backend changes** — which router, which service, which repository,
  which schema. Identify the privacy-boundary impact.
- **Frontend changes** — which page, which component, which hook, which
  query key, which types. Identify the cache-invalidation impact.
- **API changes** — every endpoint whose request/response shape changes.
  Flag any backwards-compatibility concern.
- **Tests required** — pytest cases (backend) and vitest cases (frontend)
  that prove the new behaviour, the edge cases, and the security
  properties. List them by file.
- **Risks** — every risk you identified in Step 1, with the mitigation.
- **Security considerations** — every security concern you identified in
  Step 1, with the mitigation.

Then **wait for approval**. Do not start implementation until the user
explicitly approves the plan.

### Step 4 — Implement

Only after explicit approval. Apply the plan exactly. If the
implementation requires deviating from the plan, stop, document the
deviation, and re-confirm with the user.

## Forbidden Actions

Without explicit, case-by-case approval, the AI must not:

- **Rename files, folders, modules, or packages** — the public surface
  (router paths, import paths, npm package names) is part of the
  contract.
- **Rename APIs** — endpoint paths, request/response field names, query
  parameters.
- **Rename database tables, columns, indexes, constraints** — the
  Alembic migration history is the source of truth; renaming requires
  a new migration.
- **Rename models, schemas, services, repositories** — Python class
  names are part of the import surface used by the rest of the app.
- **Rewrite working systems** — never replace a working service, router,
  or component with a "cleaner" version unless explicitly asked.
- **Remove features, endpoints, fields, columns, or tests** — even
  "unused" code may be relied on by another module, by an old client,
  or by a future rollback. The safe-deletion pattern requires an
  audit + a deprecation window.
- **Change architecture unnecessarily** — adding new layers, new
  services, new abstraction boundaries, or splitting a file is only
  justified when the existing structure cannot support the new
  requirement. Otherwise, extend the existing layer.
- **Update dependencies** — `backend/requirements.txt` and
  `frontend/package.json` are pinned. Bumping a dependency requires a
  pull request, a security review, and a CI run.
- **Change deployment, infrastructure, CI, or production configuration**
  — those are managed via separate workflows (`.github/workflows/*`,
  `docker-compose.production.yml`, `infra/*`). Do not edit them as
  part of a feature change.
- **Change authentication, authorization, role / status enums, or
  permission rules** — the security model is per-role and per-status;
  changing it requires a security review and a migration.
- **Change unrelated code** — drive-by refactors, format cleanups,
  "while I'm here" tweaks. They break `git blame`, hide regressions,
  and make code review impossible.

## Testing Rules

Every change must:

- **Add tests** for the new behaviour.
- **Update tests** for changed behaviour.
- **Run existing tests** to confirm no regression.
- **Run new tests** to confirm the new behaviour.

The AI cannot finish if tests fail. Never:

- Remove a test to make it pass.
- Disable a test with `@pytest.mark.skip` to make the suite green.
- Mark a test `xfail` to hide a real failure.
- Comment out a failing assertion.
- Inflate a hard-coded value to hide an off-by-one.
- Add a `try/except` that swallows the error to make a test pass.

If a test is wrong, FIX the test (and the code under test). If a
genuine conflict exists, STOP and ASK the user.

Required test commands (run from the repo root unless noted):

- Backend: `cd backend && python -m pytest tests/ -v`
- Frontend: `cd frontend && npx vitest run`
- Frontend type-check: `cd frontend && npx tsc --noEmit`
- Frontend lint: `cd frontend && npm run lint`

## Security Rules

Every change must evaluate, document, and (where relevant) extend:

- **Authentication** — does the endpoint need auth? Which role? Which
  status? What does the existing dependency (`get_current_user`,
  `get_current_patient`, `get_current_approved_pharmacist`,
  `get_current_admin`, `require_patient_write`, `require_pharmacist_write`,
  `require_not_under_maintenance`) cover?
- **Authorization** — does the change add an owner check, a role check,
  or a status check? Does it preserve the existing privacy boundary
  (patient name / phone / request ownership)?
- **Permissions** — does the change touch the role enum, the status
  enum, or the perk flags (`phone_perk_granted`,
  `navigation_perk_granted`)? Those are admin-managed and require
  admin-side updates.
- **Input validation** — is the input bounded (length, format, MIME,
  size)? Does the new code mirror the existing regex / magic-byte /
  CSV-validation patterns?
- **File security** — does the change write to disk? Use the
  `Storage` abstraction (`app/core/storage.py`) and a generated UUID
  filename. Never persist the user's original filename. Run the file
  through `app/core/filevalidation.py` and `app/core/image_sanitizer.py`.
- **Sensitive data** — is anything PII (name, phone, prescription
  image, pharmacy address) being added to logs, error messages, audit
  rows, or client responses? PII in logs is a privacy incident.
- **Injection risks** — is the input going into SQL, a path, a JSON
  string, an HTML rendering, or a URL parameter? The existing patterns
  (parameterised SQL, `_resolve_within_upload_dir`, CSV validation,
  `_escape_like_pattern`) MUST be mirrored.
- **Data exposure** — does the change expose a field, an endpoint, or
  a payload that was previously hidden? Privacy boundaries
  (patient name on pharmacist surfaces, phone without perk, NO
  pharmacy identity) MUST be preserved.

## Performance Rules

Always consider:

- **Database queries** — count the queries in the new code path. Add
  the count to the plan. The existing `_to_public_items` pattern
  (one perk-flag SELECT + one patient-batch SELECT, regardless of
  page size) is the model to follow.
- **N+1 problems** — every `for row in rows: db.query(...)` is
  forbidden. Pre-load with `IN_` and join, or use the existing
  batched patterns (`get_many_by_id`, joined `list_*_with_profiles`).
- **Memory usage** — does the change read an entire table into memory?
  The existing pagination (`skip` / `limit`, `page` / `page_size`) and
  `batch_size` patterns MUST be used.
- **Large datasets** — the scheduler sweep, the retention sweep, the
  notification fan-out, and the admin user list all operate on
  potentially-large sets. Every sweep must be bounded and incremental.
- **Caching** — the existing `cache_service.py` provides user-auth
  cache, unread-count cache, and dashboard-stats cache. The new code
  may add a new cache key only if it has a clear TTL, a clear
  invalidation site, and a clear write path. Never cache PII.
- **Scalability** — Pharmy is expected to scale to millions of users.
  Every new query, every new index, every new join is a 1M-user
  decision. Add the right index in the same migration that adds the
  column.

## Production Rules

Assume Pharmy will scale to millions of users. Every solution must be
production-ready:

- **No dev-only branches** in merged code. A feature flag or env-gated
  path is fine; an `if settings.DEBUG:` block in business logic is not.
- **No `print()`** — use the structured logger (`app/core/logging_config.py`).
- **No raw `except Exception:`** that swallows the traceback — log it,
  re-raise it, or convert it to the right HTTP error.
- **No `commit()` in a repository** — repositories are
  transaction-neutral (`add` / `flush` / `update` only). The service
  owns the commit. Honour this contract.
- **No untracked DB schema** — every column is in a model file AND in
  a migration file. The CI migration check (`test_migration_head.py`)
  enforces this.
- **No untracked environment variable** — every env var is declared
  in `app/core/config.py` and validated at startup.
- **No untracked dependency** — every `import` resolves to something
  in `backend/requirements.txt` or `frontend/package.json`.

---

## Database

- **Production-ish DB is Postgres at `localhost:8090`** (see `backend/.env`). SQLite in-memory is used for tests only — model changes that pass tests can still break the live DB if a migration is missing.
- **Always run `alembic upgrade head` after pulling** any change that touches `backend/app/models/` or `backend/alembic/versions/`. The dev server does NOT auto-migrate. Schema drift = silent 500s at runtime with `psycopg.errors.UndefinedColumn`.
- Migration files live in `backend/alembic/versions/`. Use generic Alembic patterns (`op.add_column` with `server_default=sa.false()` for new non-null booleans on existing tables).
- **SQLite FK enforcement is OPT-IN.** `app/database/session.py` listens on the SQLAlchemy `Engine` class and emits `PRAGMA foreign_keys=ON` on every connection. Test code MUST inherit this; never instantiate a new engine without that listener. The Postgres production DB enforces FKs natively.
- **User deletion cascades are policy-enforced by FK + RUNTIME.** A `DELETE /admin/users/{id}` cascades to `medication_requests`, `pharmacist_profiles`, `pharmacy_responses`, and `notifications` (all `ON DELETE CASCADE`). `audit_logs.actor_user_id`, `login_attempts.user_id`, `system_settings.updated_by` all `SET NULL`. The service also calls `storage.delete()` for every on-disk file (`best-effort` post-commit). Tests must cover the cascade.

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

## Medication request type (`prescription` vs `medication`)

- The two request types share the `medication_requests` table. They differ ONLY at creation time; everything after creation (accept, fulfilment, expiry, notifications, wilaya filter, CASCADE, image retention) is identical.
- **Prescription** (default, legacy): the existing flow — client-side OCR + redaction, optional manual review, prescription-mode picker ("full" / "specific"), `prescription_mode` column.
- **Medication** (new): patient uploads a photo of an actual medication product (box, bottle, package, blister pack). NO OCR, NO redaction, NO manual review, NO prescription-mode picker. The server runs a server-side AI provider on the saved file before inserting the row.
- Column: `medication_requests.request_type VARCHAR(16) NOT NULL DEFAULT 'prescription'`. Model: `backend/app/models/medication_request.py`. Migration: `c1d2e3f4g5h6_add_request_type_to_medication_requests.py`. Indexed via `ix_med_req_request_type`.
- `app/types.py` centralises the literal: `RequestType = Literal["prescription", "medication"]` and the `REQUEST_TYPES` frozenset. The router + service both re-validate the value (defence in depth).
- `manual_review` form field is preserved for backward compat but is ignored for `request_type == "medication"` (no manual review in that flow).
- The Prescription flow is byte-for-byte unchanged: same Zod schema, same OCR/redaction state machine, same `prescription_mode` semantics, same notifications fan-out. A regression test in `tests/test_medication_request_type.py::test_prescription_regression_flow_unchanged` pins this.
- The Medication flow ALWAYS goes through the AI provider. Provider selection is configurable via env (see "Medication AI validation" below). The frontend create-request form is a tab-strip (`prescription | medication`) inside `CreateRequestForm.tsx`; the Medication tab is a dedicated `MedicationFields` sub-form with its own image/description/wilaya/chifa fields and a `request_type: "medication"` marker on submit.
- Pharmacist surfaces show a per-type badge (`<RequestTypeBadge>`) on every request card / detail page. Pharmacist feed has a per-type tab filter (`?request_type=prescription` / `medication` / unset) on top of the existing search/status/date filters. Pharmacist responses + acceptance + fulfilment lifecycle are unchanged.
- Both types use the SAME image column (`image_path`); there is no separate "medication image" field. The AI provider reads the stored bytes, decides YES/NO, and the file is either accepted or best-effort deleted (with a 422 / 503 to the patient).
- Backend: `app/services/medication_validation.py` defines the provider abstraction (`MedicationValidationProvider` Protocol + `get_provider` factory). Two implementations: `_GeminiProvider` and `_OpenRouterProvider`. Each returns `True`/`False` and raises `MedicationValidationError` on any non-success (timeout, non-2xx, malformed body, missing key). A single fixed prompt asks the AI ONE question ("is this a medication product?"); the response is parsed for the literal `YES` / `NO` token.
- Env config (see `app/core/config.py`): `AI_PROVIDER` (empty | `gemini` | `openrouter`), `AI_API_KEY`, `AI_MODEL`, `AI_TIMEOUT_SECONDS`. Empty `AI_PROVIDER` is the documented "off" mode (dev / CI). Unknown provider or missing key with a configured name logs a warning and degrades to no-op (request passes through unchanged). This is the SAME pattern as the empty-Redis / empty-AI modes.
- Switch providers by setting env vars ONLY — no code change. Adding a third provider means writing a new class in `medication_validation.py` and adding a branch in `get_provider()`.
- HTTP error mapping: 422 (AI returned False) → "doesn't look like a medication" with a friendly retry message; 503 (AI provider error / unavailable) → "verification temporarily unavailable, try again". `medication_request_service._run_medication_ai_validation` cleans up the saved file in BOTH cases so a rejected/errored medication photo never leaks on disk. The original Prescription image is NEVER affected — its lifecycle is unchanged.

## Medication-image file format support (HEIC/JFIF)

- **Both medication AND prescription flows accept** `jpg`, `jpeg`, `png`, `webp`, `jfif`, `heic`, and `heif`. The allowlist is defined in **three places** that must all be kept in sync:
  1. `backend/app/services/medication_request_service.py:185-186` — `ALLOWED_IMAGE_TYPES` (MIME) + `ALLOWED_IMAGE_EXTS` (extension). The constants are imported by `manual_review_service.py`, so updates cascade.
  2. `frontend/src/lib/imageValidation.ts:12-13` — `ALLOWED_IMAGE_TYPES` + `ALLOWED_IMAGE_EXTENSIONS`. Also updates the `MESSAGES` error strings.
  3. `frontend/src/components/patient/image-dropzone.tsx:220,229` — HTML `accept` attribute on both file inputs (browse + camera).
- **Backend magic-byte sniffing** (`app/core/filevalidation.py`):
  - HEIC/HEIF: ISO Base Media File Format (ISOBMFF) with `ftyp` box. Detected by checking bytes 4-7 == `ftyp` and bytes 8-11 == a known brand (`heic`, `heix`, `heim`, `heis`, `hevc`, `hevx`, `mif1`, `msf1`). Because the first 4 bytes (box size) vary, HEIC cannot use a fixed `startswith` prefix — it's detected as a fallback in `detect_content_type()` when no standard signature matches.
  - JFIF: shares the `\xff\xd8\xff` magic with JPEG, so no separate entry needed.
  - `_DECLARED_TO_ACCEPTABLE` maps both `image/heic` and `image/heif` to `{image/heic}` since both sniff as the same ISOBMFF format.
- **Backend EXIF stripping** (`app/core/image_sanitizer.py`):
  - HEIC/HEIF go through `_strip_heic()` which uses Pillow + optional `pillow-heif` plugin. If the plugin is absent, Pillow cannot open HEIC and falls back to returning the original bytes unchanged (safe — see module docstring).
- **AI provider MIME mapping** (`app/services/medication_validation.py:_guess_mime`): maps `jfif` → `image/jpeg`, `heic` → `image/heic`, `heif` → `image/heif`. The Gemini API accepts HEIC/HEIF as `inline_data` input.
- **Frontend `createRequestSchema`**: `with_chifa` is `.optional().default("without")` so the medication tab (which doesn't render the Chifa picker) doesn't silently block Zod validation. The prescription tab enforces Chifa via button-disabled logic (`!withChifa`), not the schema.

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

## Navigation perk (Phase F9.4)

- **`navigation_perk_granted` on `pharmacist_profiles`** is a per-pharmacy boolean flag. Default `False`. Admins toggle via `POST/DELETE /admin/pharmacies/{user_id}/navigation-perk`. Mirrors the phone-perk pattern; both perks are independent (granting one does NOT flip the other).
- **Privacy boundary enforced at READ time on the patient detail DTO.** The `PatientResponseItem` carries `navigation_perk_granted: boolean | null`:
  - **`true`** on YES responses from a perked pharmacy — the patient sees a directions icon next to the pharmacy name and Google Maps auto-opens on accept.
  - **`false`** on YES responses from a non-perked pharmacy — no icon, no auto-open.
  - **`null`** on NO responses — the patient learns neither pharmacy identity nor perk state (same privacy boundary as `pharmacy_name` / `pharmacy_address`).
- **Google Maps URL format** (frontend `lib/maps.ts`): `https://www.google.com/maps/dir/?api=1&destination=<urlencoded_address>`. Uses `pharmacy_address` as the destination (no lat/lng needed; Google geocodes). The URL works on desktop (opens maps.google.com) and mobile (opens the native Maps app if installed, falls back to the web app). No API key required.
- **Auto-open on accept** is in the patient's `request-detail.tsx` `onConfirmAccept` handler: after the accept mutation resolves, if `target.navigation_perk_granted === true && target.pharmacy_address` is set, `window.open(url, "_blank", "noopener,noreferrer")` fires and a toast confirms.
- **`/admin/pharmacies` lists both perks** side-by-side with independent filter dropdowns (`perk` and `navigationPerk` query params AND together). Each row has grant/revoke buttons for both.
- **`PharmacyPerkResponse` carries both flags** so the admin UI can re-render both columns from a single response without a follow-up GET.
- **Migration** `q6r7s8t9u0v1` adds `navigation_perk_granted` (down-revises `p5q6r7s8t9u0`).

## Admin user deletion (Phase F9.3)

- **Two new endpoints** on `/admin/users/{id}`:
  - `GET /admin/users/{id}/delete-impact` → `DeleteImpactRead` (preflight counts: `medication_requests`, `pharmacy_responses`, `notifications`, `files_to_delete`). Available for the frontend to render a richer confirmation dialog; the current UI uses a simpler confirm.
  - `DELETE /admin/users/{id}` → `UserDeleteResponse` (same counts after a successful cascade).
- **CASCADE rules** (set on the model `ForeignKey` definitions; SQLite tests need `PRAGMA foreign_keys=ON` per connection to enforce them):
  - `medication_requests.patient_id` → CASCADE (deleting a patient wipes their requests)
  - `pharmacist_profiles.user_id` → CASCADE (deleting a pharmacist wipes their profile)
  - `pharmacy_responses.pharmacist_id` → CASCADE
  - `notifications.user_id` → CASCADE
  - `audit_logs.actor_user_id` → SET NULL (audit row stays, actor anonymised)
  - `login_attempts.user_id` → SET NULL
  - `system_settings.updated_by` → SET NULL
  - `medication_requests.accepted_response_id` / `fulfilled_by_response_id` → SET NULL on the underlying `pharmacy_responses.id` (the response is CASCADE'd; the request's pointers become NULL via SET NULL).
- **Authorisation guards** (in `AdminService.delete_user`, run BEFORE the status check so an unauthorized caller never sees a "user doesn't exist" reveal):
  - 400 if `actor.id == user_id` (self-delete guard).
  - 400 if `user.role == "admin"` (admins cannot be deleted via this endpoint — protection against accidental lockout).
  - 404 if the user does not exist (idempotent: a second DELETE on an already-deleted user returns 404).
- **Single-transaction pattern**: the audit row (`action="user_deleted"`) is written BEFORE the `db.delete(user)` so the acting admin is recorded. File deletion is best-effort post-commit (a permission error on a stray file does NOT roll back the DB delete).
- **Cache invalidation** on success: `cache.delete(KEY_DASHBOARD_STATS)` + `cache.delete_user_auth(str(user.id))` (mirrors `suspend_user`).
- **Frontend** has a per-row trash icon on `/admin/users` and a danger-zone button on `/admin/users/:id`. Both are hidden when the target is the acting admin or another admin (mirrors the backend 400). The detail page navigates back to the list on success.

## SQLite FK enforcement (test infra)

- SQLite (used by the test suite) does NOT enforce foreign-key constraints by default. Without `PRAGMA foreign_keys=ON`, `DELETE` on a parent row silently leaves child rows orphaned even when the model defines `ondelete="CASCADE"`.
- **Fix in `backend/app/database/session.py`**: a `sqlalchemy.event` listener on the `Engine` class (so every connection — including the test suite's in-memory `:memory:` DBs) issues `PRAGMA foreign_keys=ON` on connect.
- This is a SQLite-only concern; Postgres enforces FKs natively.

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
- **Arabic label detection ordering (Phase F9.2 fix).** `detectNameZones` in `prescriptionRedaction.ts` MUST check two-token phrases BEFORE single-token labels. If the order is reversed, a phrase like `اسم` + `المريض` (where each half is itself a label token) is consumed by the single-token pass separately, producing two zones instead of the one merged zone the user expects. The original code had single-token-first; the phrase handler was dead code for any pair where both halves are labels.
- **`normalizeArabic` strips whitespace AND Unicode punctuation** (`\p{P}` via the `u` flag) in addition to bidi control marks. Tesseract frequently emits multi-word Arabic labels with internal spaces (`اسم المريض`) and trailing punctuation (`اسم المريض :`); both must collapse to the same canonical form so the single-token regex matches. The canonical form for `اسم المريض` is `اسمالمريض` — note the ي is U+064A (Arabic Yeh), NOT U+06CC (Farsi Yeh / ی). The two look identical but are different code points and `normalizeArabic` does NOT fold them. When adding a new multi-word Arabic label to the regex, double-check the ی vs ي distinction.
- **Privacy safety net for multi-word Arabic labels.** The doctor-name label `اسم الطبيب` and the treating-doctor label `الطبيب المعالج` are intentionally NOT auto-redacted. The user's prescription had `اسم المريض` (the patient name) AND `الطبيب المعالج:` (the doctor) printed; auto-redacting the doctor would silently hide a row the user might not have wanted hidden. The doctor name is a separate PII decision the user should make manually. The regression test `rejects doctor-name and other non-patient multi-word labels` in `prescriptionRedaction.test.ts` pins this.
- **Auto-confirm when zones are detected (skip the editor).** `useRedactPrescription.redact(file, onRedacted)` takes an optional `onRedacted` callback. If zones are auto-detected AND the callback is provided, the hook SKIPS the editing phase entirely: `ocr-running → redacting → done`, then fires `onRedacted(redactedFile)`. The user never sees the editor — the OCR-detected zones are trusted and the photo is redacted straight through. The `CreateRequestForm` form passes `onConfirmRedaction` to `redact()` and the editor's onConfirm is only reached in the manual fallback (no zones detected → user draws boxes). The shared `runRedaction(image, zones)` helper is called by both the auto-confirm path inside `redact()` and the manual `confirm()` (no-arg, uses the stored callback). If the form forgets to pass `onRedacted` to `redact()`, the hook falls back to the old behaviour (enter editing, manual confirm) AND `confirm()` becomes a no-op without a registered callback (defensive: never produce an unclaimable redacted File). The Retake button on the success banner is the escape hatch if auto-detection is wrong.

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

## Manual crop moderation (Phase — current)

- **`backend/app/services/manual_review_service.py`** — full lifecycle: lock acquire, heartbeat, cancel, approve, approve-with-edit, reject, scheduler expiry. The service manages exclusive review locks with TTL and heartbeat.
- **`backend/app/routers/admin_manual_reviews.py`** — 7 endpoints under `/admin/manual-reviews`: list, get-detail (acquires lock), heartbeat, cancel-review, approve, approve-with-edit, reject, and image serving.
- **`backend/app/schemas/manual_review.py`** — `ManualReviewListItem`, `ManualReviewDetail`, `ManualReviewListResponse`, `RejectRequest`, `ManualReviewApprovedResponse`, `LockStatus`.
- **Migration `4c67b2e0dd97`** — adds `manual_review_expires_at`, `manual_review_locked_by` (FK→users.id, ON DELETE SET NULL), `manual_review_lock_expires_at` to `medication_requests`.
- **Status lifecycle**: `pending_manual_review` → `active` (on approve, with pharmacist fan-out) or row deleted (on reject/expire). The feed already filters `status='active'`, so approved reviews appear automatically.
- **Locking**: 15-min lock TTL (`MANUAL_REVIEW_LOCK_TTL_MINUTES`), acquired on GET detail, renewed via heartbeat POST. Lock contention returns 423 with the locker's identity. Release on cancel/approve/reject.
- **Three notification types** added to `notification_service.py`: `manual_review_approved`, `manual_review_rejected`, `manual_review_expired`.
- **Four audit actions**: `manual_review_created`, `manual_review_approved`, `manual_review_rejected`, `manual_review_expired`.
- **DashboardStats** in `schemas/admin.py` gained `pending_manual_reviews`, `approved_manual_reviews`, `rejected_manual_reviews`, `expired_manual_reviews` (the last three counted from audit_logs).
- **Config env vars** (`config.py`): `MANUAL_REVIEW_TTL_HOURS` (24), `MANUAL_REVIEW_LOCK_TTL_MINUTES` (15), `SCHEDULER_MANUAL_REVIEW_EXPIRE_INTERVAL_SECONDS` (300).
- **Scheduler** (`scheduler.py`) added `expire_manual_reviews` job, runs every `SCHEDULER_MANUAL_REVIEW_EXPIRE_INTERVAL_SECONDS`.
- **SQLite timezone**: All comparison with `manual_review_expires_at` / `manual_review_lock_expires_at` must use `to_aware_utc()` from `app.core.timeutil` because SQLite returns naive datetimes from `DateTime(timezone=True)` columns.
- **`create_request` in `medication_request_service.py`** accepts `manual_review: bool = False`. When True, status is `pending_manual_review` and `manual_review_expires_at` is set.
- **Router wiring**: `POST /requests` accepts a `manual_review: bool = Form(False)` field and passes it to the service. The frontend must set this to `true` when the patient had to draw the redaction box manually (OCR found no PII zones). Default `false` means auto-redacted (zones detected) and goes straight to `active`.
- **`pending_manual_review` enters `REQUEST_STATUS_META` with tone `info`, label "Under review".** Without it, `RequestStatusPill` would crash on the new status because the `Record<RequestStatus, ...>` exhaustiveness check is silently bypassed by the project's TS config (`noUncheckedIndexedAccess: false`).
- **Frontend `needsManualReviewRef` must be a REF, not state.** The redaction hook's `onConfirmRedaction` callback calls `redaction.reset()` at the end, which flips `status` to `"idle"`. Tracking the manual-review signal on `useState` would let a `useEffect` keyed on `status === "idle"` clobber it back to `false` *right before submit*, sending a manually-redacted request to the pharmacist feed with `manual_review: false`. A ref is reset explicitly in `onFileChange` (new pick + Retake) and on the `status === "editing"` transition. Initial implementation used state — see the inline comment in `CreateRequestForm.tsx` for the regression.
- **`medication_requests.status` is `String(32)`, not 20.** Migration `b08e286c5bc8` widens the column to fit `pending_manual_review` (22 chars > old 20). New status strings must be ≤32 chars; longer values get `psycopg.errors.StringDataRightTruncation` at INSERT and the request 500s. Update the model AND run a new migration in the same change.

## Phase 2 — Refresh-token hardening (delivered)

### Rate limiting on `/auth/refresh` (H3)

- **`RefreshRateLimiter` in `backend/app/services/refresh_rate_limiter.py`** is a per-hashed-IP sliding-window limiter. Defaults: `REFRESH_RATE_LIMIT=30`, `REFRESH_RATE_WINDOW_SECONDS=60`. On breach it raises 429 with `Retry-After: <window>`. The check runs BEFORE the cookie lookup so brute-force enumeration of refresh token hashes never reaches the DB.
- **In-memory, not shared across workers** — sufficient for this endpoint because the limit is a safety net, not a hard security boundary. A worker restart resets the window. If you need cross-worker accuracy, mirror the upload-rate-limiter pattern (`CacheService.incr_with_ttl` + DB fallback).
- **`rate_limit_rejections_total{limiter="refresh",scope="ip"}`** counter increments on every breach (try/except-wrapped, never breaks the limiter). Wire this into the existing Grafana panel.

### Audit events on refresh paths (H2)

All refresh-token operations now write audit rows via `AuditLogService.log_action` (savepoint-protected, never breaks the business path). New actions:
- `refresh_token_rotated` — actor=user.id, entity=old session.id, on every successful rotation
- `refresh_token_reuse_detected` — actor=None, entity=user.id, on reuse (paired with the existing reuse-revokes-all-sessions logic)
- `session_revoked` — actor=user.id, entity=session.id, on normal logout
- `session_revoke_owner_mismatch` — actor=expected_user_id, entity=actual_user_id, on the 403 path (defense-in-depth audit trail)
- `all_sessions_revoked` — actor=None, entity=user.id, on logout-all

The `entity_type` is `refresh_session` for all five. These are flushed via savepoint; they become durable when the router's `db.commit()` runs.

### SameSite cookie review (M1) — verified correct

- **`REFRESH_COOKIE_SAMESITE = "lax"`** is the right choice for a refresh cookie: sent on top-level navigations (needed for the OAuth login redirect from `/auth/login/oauth`), blocked on cross-site subresource requests (CSRF defense). `Strict` would break the OAuth flow; `None` would require `Secure` unconditionally and is less safe. The cookie is also `HttpOnly` and path-scoped to `/auth` for defense-in-depth. **No change required.**

### Logout-all double-commit (M3) — inspection note, NOT YET FIXED

- **The issue**: `AuthService.invalidate_user_tokens` (`auth_service.py:357`) commits internally before returning. The router (`auth.py:228-231`) then calls `RefreshTokenService.revoke_all_for_user` (flush only) and `db.commit()` again. If `revoke_all_for_user` fails (DB error, race, etc.), the token_version bump is already durable but the session revocations are not — an inconsistent state where the user is "logged out" of access tokens but their refresh sessions still exist.
- **Confirmed scope**: `invalidate_user_tokens` has exactly one caller (`/auth/logout-all` only). A `grep` across the repo confirms this.
- **Proposed fix** (not applied — requires separate approval): remove `self.db.commit()` from `invalidate_user_tokens`. The audit log uses a savepoint and needs no explicit commit. The router's `db.commit()` at the end will then commit the token_version bump, the session revocations, AND the audit row atomically. If the function ever gains a second caller, the new caller must own its own commit (e.g. wrap the call + commit in a service-level transaction).
- **Why not fixed in Phase 2**: the AI constitution forbids "rewriting working systems" and requires an explicit, approved change request for refactors that touch transaction boundaries. This finding is documented here so the next refactor pass can pick it up.

### Frontend interceptor tests (M6)

- **`frontend/src/api/client.test.ts`** (19 tests) mocks `axios` at the module level via `vi.hoisted()` (vitest 2.x) to capture the interceptor callbacks registered at module-load time. Tests cover: request auth header injection, 401 routing (auth bypass / already-retried / silent refresh / refresh failure / `_noRefresh` flag), 403 / 503 / 5xx / network error handler routing, and the `_silent` flag short-circuit. `toHttpError` extraction is also covered.
- **`vi.hoisted()`** is required because `vi.mock` is hoisted to the top of the file — any variable used in the factory's return value must be initialized by `vi.hoisted()` to escape the temporal dead zone.
- The mock exposes `post` and `request` as captured `vi.fn()` instances so tests can assert on refresh calls and on the post-refresh retry.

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
- **All `useEffect` / `useCallback` / `useMemo` / `useRef` calls must sit ABOVE every early `return` (loading skeletons, error states, 404 fallbacks).** Placing a hook after a conditional `return` makes it appear on some renders and not others, which trips React's Rules of Hooks and crashes the page with "Rendered more hooks than during the previous render" the moment the conditional flips (e.g. query loading → query resolved). This bit `AdminManualReviewDetailPage` when the edit-preview cleanup `useEffect` was added after the `isLoading` / `isError` guards — moving it above the guards fixed it. Same rule applies if a `useRef` is needed inside a non-trivial helper: declare it at the top of the component and pass it down, or split the helper into a child component rendered below the guards.

## Admin redact-image feature (manual-review detail)

- **Two-step workflow**: admin redacts (draws black boxes in `RedactionEditor` overlay) → image is swapped via `POST /admin/manual-reviews/{id}/redact` → status stays `pending_manual_review` → admin then Approves or Rejects separately. This replaces the old one-step "Replace image" → "Save & approve" flow.
- **Backend `POST /admin/manual-reviews/{id}/redact`**: `ManualReviewService.redact()` saves the new image, deletes the original best-effort post-commit, writes a `manual_review_redacted` audit action, and returns `ManualReviewRedactResponse` (status stays `pending_manual_review`). The method is between `_release_lock` and `approve` in the service file.
- **Audit action `manual_review_redacted`** records that an admin replaced the image. The deleted original is not recoverable — this is an irreversible change by design.
- **Frontend flow**: "Redact image" button → loads original image dimensions via hidden `Image()` → opens a full-screen `Dialog` containing `RedactionEditor` (no OCR, manual draw only) → admin draws zones → confirm → `redactToBlob()` produces JPEG → `useRedactManualReview` mutation uploads it → on success, a green "Image redacted" banner appears, Approve/Reject buttons become active.
- **`useRedactManualReview` hook**: uses `manualReviewsApi.redact()` (FormData multipart upload), invalidates both the list query and the detail query on success so the new image shows immediately.
- **No OCR**: admin draws zones manually in `RedactionEditor`. The editor starts with an empty `redactZones` state; the Upload/Confirm button stays disabled until ≥1 zone exists (same privacy gate as the patient flow).
- **File handling**: `redactToBlob()` is called with the original image URL (already fetched with Bearer token via `useObjectUrl`), zones, and default JPEG quality 0.85 / maxDim 2048. The resulting `File` is uploaded as `multipart/form-data` under the `image` field.
- **Error states**: `redactError` for rendering/upload failures; locked-button while mutation is in flight; pre-existing `actionError` for approve/reject errors.
- **Schema `ManualReviewRedactResponse`**: `message`, `request_id`, `image_path`, `status` (always `"pending_manual_review"`).
- **Tests**: `test_redact_replaces_image_status_stays_pending` (200, path changes, status unchanged), `test_redact_without_lock_returns_423` (423 without acquiring lock). Both in `test_manual_review.py`. TypeScript: 0 errors, full test suite green.
- **Post-redact UI refresh MUST bust the browser cache, not just re-fetch**: the admin detail page renders the prescription image through `useObjectUrl(manualReviewsApi.imageUrl(reviewId))`. The path is a static string — only the file behind the URL changes after a successful redact (the backend updates `medication_requests.image_path` server-side, but the URL itself is unchanged). The image endpoint at `/admin/manual-reviews/{id}/image` returns a `FileResponse` which FastAPI automatically decorates with `ETag` and `Last-Modified`. **Calling `useObjectUrl`'s `retry()` is NOT enough** — the re-fetch hits the same URL, the browser serves the cached original bytes (or returns `304 Not Modified` for an unchanged ETag). The displayed `<img>` stays stale. **Fix**: append a cache-busting query parameter to the path on every successful redact. The page holds an `imageVersion` state (initialized to 0) and `imagePath = manualReviewsApi.imageUrl(reviewId) + (imageVersion > 0 ? "?v=" + imageVersion : "")`. `onRedactConfirm.onSuccess` calls `setImageVersion((v) => v + 1)`. The path change triggers `useObjectUrl` to re-fetch, AND the browser treats it as a brand-new URL — no cache hit, the new redacted bytes are guaranteed to come back. **Backend correctness is unaffected** — the file on disk + DB row were always right; only the in-page `<img>` was stale. The same invariant applies to any future "replace-the-blob-behind-a-static-URL" mutation (e.g. profile photo, pharmacist proof document, etc.). If a flow changes the bytes behind a `useObjectUrl` path, it MUST change the URL too — not just rely on retry().

### Critical: lock persistence (flush vs commit)

`_acquire_lock` and `heartbeat` in `ManualReviewService` only call `self.db.flush()`, NOT `self.db.commit()`. This means the lock is only visible within the current transaction. In production, each HTTP request gets its own DB session (`get_db` creates a new `SessionLocal` per request), so the lock acquired by `GET /admin/manual-reviews/{id}` would be rolled back when that request's session closes — making it invisible to the subsequent `POST` that checks the lock.

The test suite hides this: the `client` fixture overrides `get_db` to yield the **same** `db_session` for all requests in a test, so a flush in one request is visible to the next because they share one session + transaction.

**Fix applied in `admin_manual_reviews.py` router**: both `get_manual_review_detail` and `manual_review_heartbeat` now call `db.commit()` after the service call. The write endpoints (approve, reject, redact, etc.) already called `self.db.commit()` inside the service and need no further changes. This is defense-in-depth: if a future endpoint forgets to commit, the lock won't be visible across requests.

## Admin System page — Scheduler readiness card state mapping

- **The shared `HealthCheck` component in `frontend/src/pages/admin/system.tsx` classifies ONLY `value === "ok"` or `value === "healthy"` as success — everything else renders red.** This is correct for the Database and Migrations checks (whose backend values are exactly `"ok"` or the migration head string), but it is WRONG for the Scheduler check.
- **The backend `scheduler_ok()` (`backend/app/services/health_service.py:89-97`) returns four possible strings:**
  - `"running"` — enabled and APScheduler is firing jobs → healthy
  - `"disabled"` — env-configured off (all `SCHEDULER_*_INTERVAL_SECONDS=0`) → valid config, not a fault
  - `"not running"` — enabled but the in-process APScheduler handle is null/stopped → real fault
  - `"error: …"` — exception path → real fault
- **Pre-fix symptom**: the Scheduler card on `/admin/system` rendered `red dot · OK · "running"` for a healthy scheduler because `"running"` failed the `value === "ok"` whitelist. Operators could not visually distinguish a working scheduler from a broken one.
- **Fix**: a sibling `SchedulerHealthCheck` component (sits below `HealthCheck` in the same file) whitelists `"running"` and `"disabled"` as success states. The dot uses `bg-success` (running), `bg-muted-foreground` (disabled), or `bg-danger` (anything else). The Badge tone mirrors that: `success`, `neutral`, `danger`. The shared `HealthCheck` is UNCHANGED — Database and Migrations cards stay byte-identical.
- **CRITICAL — do not extend the shared `HealthCheck` whitelist.** A future "minimal" refactor that adds `"running"` / `"disabled"` to the shared `isOk` test would silently turn a real Database or Migrations outage green. The success criterion is per-check on purpose. Keep the scheduler-specific whitelist in `SchedulerHealthCheck`.
- **Unknown strings fall through to danger on purpose.** If a future backend change makes `scheduler_ok()` return a new string (e.g. `"degraded"`), the card will render red until the frontend is updated. This is the safe direction — a future regression never silently renders green on this operator surface.
- **The 4 regression tests** in `frontend/src/pages/admin/system.test.tsx` (under the `scheduler readiness card` describe block) pin each state: `running`→green, `disabled`→muted, `not running`→red, unknown error string→red. The "unknown error" test is the defensive guard against silent green.
- **Liveness card is unaffected.** The `live.scheduler` string rendered as a Badge inside the Liveness card's green "OK" row stays unchanged — that badge is informational and the Liveness card's overall OK state is driven by the liveness endpoint's `status` field, not by the scheduler string.




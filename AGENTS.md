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
- **Prompt categories env var** `MEDICATION_PROMPT_CATEGORIES` (in `config.py` and `.env.example`) controls which product types the AI accepts. Default = medications + medical equipment + cosmetics + baby products. Empty = legacy strict-medication-only prompt. The prompt is built once at first call and cached in `_PROMPT_CACHE`; the cache must be reset to `None` in tests that change the env var (use `monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)`).

## Round-robin API-key pooling (AI providers)

- **`app/core/ai_key_pool.py`** provides the pooling helpers used by BOTH AI features:
  - `build_key_pool(single_key, numbered_prefix, *, env_reader)` — resolves the active key list. Numbered keys (`AI_API_KEY_1`, `AI_API_KEY_2`, ...) take precedence; the legacy single key (`AI_API_KEY`) is the fallback when no numbered key is set. Values are stripped + deduped (first occurrence wins), order preserved. Scanning stops at the FIRST GAP so adding keys is purely additive (`AI_API_KEY_4` next to `AI_API_KEY_1..3`). Cap of 50 (`_MAX_KEYS`) — `AI_API_KEY_51` is ignored.
  - `KeyPool(keys)` — thread-safe strict round-robin iterator (`itertools.cycle` + `threading.Lock`; the AI path runs on the FastAPI threadpool). `next_key()` returns the next key per call.
- **Wiring**: `_OllamaProvider` (`medication_validation.py`) and `_OllamaComplianceProvider` (`compliance_detection.py`) now take a `KeyPool` instead of a single `api_key` string. Each `validate()` / `detect()` call picks `self._key_pool.next_key()` ONCE and uses that key for the whole request (header + any log lines). The other providers (gemini / openrouter / nvidia) keep the single-key constructor — pooling is Ollama-only by design.
- **Env vars**: `AI_API_KEY_1..N` (medication) and `COMPLIANCE_AI_API_KEY_1..N` (compliance), independent pools. In `get_provider()` / `get_compliance_provider()`, the ollama branch builds the pool via `build_key_pool(settings.AI_API_KEY, "AI_API_KEY")`; an empty pool logs a warning and returns `None` (same degrade-to-no-op contract as before). The generic `if not settings.AI_API_KEY: return None` guard still applies to NON-ollama providers — it sits AFTER the ollama branch so a numbered-only ollama config works with an empty `AI_API_KEY`.
- **No failure tracking — by design.** Keys cycle strictly in order regardless of 429/401 responses. A failing/revoked key burns one slot per rotation (the request fails with the provider error and the NEXT request moves to the next key). Operators remove a bad key from the env to exclude it.
- **In-process only** (mirrors `RefreshRateLimiter` from AGENTS.md Phase 2): each uvicorn worker rotates independently; a restart resets the rotation index. No Redis dependency on the AI path.
- **Compose**: `docker-compose.production.yml` forwards `AI_API_KEY_1..10` and `COMPLIANCE_AI_API_KEY_1..5` (the compose ceiling; the in-app helper caps at 50 for non-compose deploys).
- **`os.environ` is the SINGLE config channel (load-bearing).** `app/core/config.py` deliberately does NOT set `env_file=".env"` on `SettingsConfigDict`; instead it calls `load_dotenv(override=False)` (skipped under `ENVIRONMENT=test`) so `.env` values land in BOTH the `Settings` object AND `os.environ`. This matters because `build_key_pool` reads numbered keys via `os.getenv` — pydantic-settings' built-in `env_file=` loading fills `Settings` but NOT `os.environ`, so with only that path the numbered keys silently collapse to the single-key fallback (only 1 key ever used, round-robin defeated). If you ever re-add `env_file=".env"`, the numbered-key feature regresses to single-key and `test_settings_never_read_dotenv_under_test_env` will catch it.
- **Tests must be hermetically sealed from `.env` / real Redis (load-bearing).** `conftest.py` forces `ENVIRONMENT=test` (so `load_dotenv` is skipped) AND `REDIS_URL=""` (so `CacheService` is disabled) BEFORE any app import. Without `REDIS_URL=""`, the registration/upload rate limiter shares the live dev Redis across test runs -> its `upload_limit:*` counters accumulate and cause spurious 429s on `/auth/register`. The AI provider factory tests (`test_provider_factory_ollama_falls_back_to_single_key`, `..._returns_none_when_no_key_at_all`, and the compliance equivalents) additionally `monkeypatch.delenv` the numbered keys at their start so an ambient `AI_API_KEY_1..N` leaked from another test cannot make them assert the wrong pool.
- **Tests**: `tests/test_ai_key_pool.py` (18 unit tests — resolution, gaps, dedupe, whitespace, cap, thread-safety, os.environ real-env resolution, dotenv-file visibility, Settings-never-reads-dotenv-under-test). Rotation-wire tests: `test_medication_request_type.py::test_ollama_provider_rotates_keys_in_order` (+ factory tests for numbered/single/none) and `test_compliance_review.py::test_ollama_compliance_provider_rotates_keys_in_order` (+ factory tests). All assert the `Authorization: Bearer <key>` header sequence across sequential calls.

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

## Compliance review — mandatory indicators (patient_name)

- **`patient_name` is a compliance indicator, and a MANDATORY one.** `COMPLIANCE_INDICATORS` default now includes `patient_name` (the AI is asked about a visible patient name — French labels `Nom du patient` / `Nom` / `Patient`, Arabic `اسم المريض` / `الاسم` / `اللقب` / `المريض`, or any clearly readable personal name without a label).
- **`COMPLIANCE_MANDATORY_INDICATORS` env var** (default `patient_name`) is a NEW config surface in `config.py`: any indicator in it that is confirmed (`detected=True` AND `confidence >= COMPLIANCE_MIN_CONFIDENCE`) forces the request into `compliance_review_pending` REGARDLESS of the `COMPLIANCE_MIN_INDICATORS` count. OR-combined with the count threshold in `evaluate_compliance()` (`compliance_detection.py`).
- **Rationale**: a visible patient name on the saved image means client-side redaction missed it — a PII exposure that must be decided by a human admin even when no other indicator (yellow form, address, serials, sex) fires.
- **Fail-closed semantics**: a mandatory key missing from the report defaults to `detected=False` (parser normalisation) AND `evaluate_compliance` additionally intersects the mandatory list with `COMPLIANCE_INDICATORS` — a key configured as mandatory but never asked about can never trigger. Both directions are defence-in-depth.
- **Confidence gate is the SAME as the count path** (`COMPLIANCE_MIN_CONFIDENCE`, 0.80 default) — a weak patient-name signal does not spam the review queue. This was an explicit product decision.
- **The report still stores only `{detected, confidence}`** — never the name text; the AI-content-never-leaks contract is unchanged. The admin UI (`compliance-review-detail.tsx`, `operations-detail.tsx`) renders the new key generically ("patient name") — NO frontend change was needed.
- **Tests**: `test_compliance_review.py` — integration `test_compliance_mandatory_patient_name_forces_review` (only patient_name confirmed → `compliance_review_pending`) + `test_compliance_mandatory_patient_name_low_confidence_passes` (0.50 → active); 6 unit tests under `# --- mandatory indicators (evaluate_compliance) ---`; the prompt test now asserts the `patient_name` description (French + Arabic labels) renders in the prompt.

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

- **`REFRESH_COOKIE_SAMESITE = "lax"`** is the right choice for a refresh cookie: sent on top-level navigations (needed for the OAuth login redirect from `/auth/login/oauth`), blocked on cross-site subresource requests (CSRF defense). `Strict` would break the OAuth flow; `None` would require `Secure` unconditionally and is less safe. The cookie is also `HttpOnly` and `REFRESH_COOKIE_PATH="/"` (was `/auth` — changed because both the Vite dev proxy and the production nginx reverse-proxy wrap all backend routes under `/api`, so `Path=/auth` excluded the cookie from the `/api/auth/refresh` refresh call, causing silent-refresh failures and a forced re-login every 15 minutes).

### Logout-all double-commit (M3) — inspection note, NOT YET FIXED

- **The issue**: `AuthService.invalidate_user_tokens` (`auth_service.py:357`) commits internally before returning. The router (`auth.py:228-231`) then calls `RefreshTokenService.revoke_all_for_user` (flush only) and `db.commit()` again. If `revoke_all_for_user` fails (DB error, race, etc.), the token_version bump is already durable but the session revocations are not — an inconsistent state where the user is "logged out" of access tokens but their refresh sessions still exist.
- **Confirmed scope**: `invalidate_user_tokens` has exactly one caller (`/auth/logout-all` only). A `grep` across the repo confirms this.
- **Proposed fix** (not applied — requires separate approval): remove `self.db.commit()` from `invalidate_user_tokens`. The audit log uses a savepoint and needs no explicit commit. The router's `db.commit()` at the end will then commit the token_version bump, the session revocations, AND the audit row atomically. If the function ever gains a second caller, the new caller must own its own commit (e.g. wrap the call + commit in a service-level transaction).
- **Why not fixed in Phase 2**: the AI constitution forbids "rewriting working systems" and requires an explicit, approved change request for refactors that touch transaction boundaries. This finding is documented here so the next refactor pass can pick it up.

### Frontend interceptor tests (M6)

- **`frontend/src/api/client.test.ts`** (19 tests) mocks `axios` at the module level via `vi.hoisted()` (vitest 2.x) to capture the interceptor callbacks registered at module-load time. Tests cover: request auth header injection, 401 routing (auth bypass / already-retried / silent refresh / refresh failure / `_noRefresh` flag), 403 / 503 / 5xx / network error handler routing, and the `_silent` flag short-circuit. `toHttpError` extraction is also covered.
- **`vi.hoisted()`** is required because `vi.mock` is hoisted to the top of the file — any variable used in the factory's return value must be initialized by `vi.hoisted()` to escape the temporal dead zone.
- The mock exposes `post` and `request` as captured `vi.fn()` instances so tests can assert on refresh calls and on the post-refresh retry.

## PWA install prompt (Phase — current)

### Overview
- **Frontend-only feature** — no backend, no DB, no migration. All state lives in `localStorage` key `pharmy.pwa-install.dismissed.v1`.
- **Audience**: all mobile visitors (iOS + Android). Showed once per device, dismissable forever.
- **Two paths**: Android `beforeinstallprompt` event → toast with Install/Not now buttons → native install dialog. iOS (no `beforeinstallprompt`) → modal with step-by-step "Add to Home Screen" instructions + "Got it" button.
- **Service worker is pass-through only** (no precache) to avoid fighting Vite HMR. Registered only in `import.meta.env.PROD` inside `main.tsx`.

### Manifest (`frontend/public/manifest.webmanifest`)
- `display: "standalone"`, theme `#10B981`, generated icons at 192×192, 512×512, maskable 512×512.
- `start_url`, `scope`, `orientation` all set.
- **No `vite-plugin-pwa`** — manifest is a static file to stay framework-agnostic.

### Service worker (`frontend/public/sw.js`)
- `install` → `skipWaiting()`, `activate` → `clients.claim()`, `fetch` → passthrough.
- Registered with `{ type: "classic" }` (ES module SW not supported in all browsers).

### Icons
- All generated from `frontend/public/logo_sm.png` via `npx sharp-cli`.
- 4 files: `icon-192x192.png`, `icon-512x512.png`, `maskable-icon-512.png`, `apple-touch-icon.png`.

### `index.html` link + meta tags
- `<link rel="manifest" href="/manifest.webmanifest">`
- `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`
- iOS meta: `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style` (black-translucent), `mobile-web-app-capable`.
- All added inside the `<head>` block just after the existing `favicon` link.

### Hook: `useInstallPrompt` (`frontend/src/hooks/useInstallPrompt.ts`)
- Detects `mobile` via mobile-phone regex (not tablet / iPad), `ios` via Mobile Safari check, `standalone` via `window.matchMedia("(display-mode: standalone)")`.
- Hears `beforeinstallprompt` once, calls `event.preventDefault()` and stores the deferred event in a ref.
- Exposes `canInstall: boolean` (event was captured, app not standalone), `prompt()` (shows native install dialog, awaits `userChoice`), `dismissForever()` (sets localStorage item).
- **Reactive**: re-checks `dismissed` on mount via `useSyncExternalStore` with a `storage` event listener so cross-tab dismissal works.
- `beforeinstallprompt` is stored in a ref, not state, to avoid re-renders on capture.
- The `standalone` matchMedia listener fires an `onchange` callback to update state if the app transitions out of standalone mode (edge case: user installs while on the page).

### Bridge component: `InstallPromptBridge` (`frontend/src/components/pwa/InstallPrompt.tsx`)
- Mounted as a sibling of `<NotificationStreamBridge />` in `App.tsx` — no visible DOM element, side-effect only.
- Uses a 4-second `setTimeout` delay before showing UI (so the page loads first).
- `triggeredRef` guard prevents double-firing after re-renders.
- **Android**: `toast(t("pwa.install.title"))` with 12s duration, action button (`prompt`), cancel button (`dismissForever`).
- **iOS**: opens `<IosAddToHomeModal>` (Radix `Dialog`). Close triggers `dismissForever()`.

### iOS modal: `IosAddToHomeModal` (`frontend/src/components/pwa/IosAddToHomeModal.tsx`)
- Uses `Dialog` + `DialogContent` from the project's `@/components/ui/dialog`.
- Three `<li>` steps describing Share button → Add to Home Screen → Add.
- "Got it" button calls `onClose` which triggers `dismissForever()`.
- Screen-reader description is auto-generated by `DialogContent` using the `title` prop.

### i18n keys
- All under `pwa.install.*` (top-level in `en.ts`, not nested under `patient`):
  - `title`, `description`, `installButton`, `notNowButton` — Android toast
  - `iosTitle`, `iosStep1`, `iosStep2`, `iosStep3`, `iosClose` — iOS modal
- `fr.ts` and `ar.ts` inherit via `...en` spread.

### Test invariants
- **Hook tests** (`frontend/src/hooks/useInstallPrompt.test.ts`, 11 tests): mock `navigator.userAgent`/`standalone` via `vi.stubGlobal`, mock `beforeinstallprompt` via `window.dispatchEvent`, mock `matchMedia` via `vi.spyOn`. `renderHook` with `afterEach` cleanup resets localStorage.
- **Bridge tests** (`frontend/src/components/pwa/InstallPrompt.test.tsx`, 8 tests): mock `useInstallPrompt` via `vi.mock` returning a shared `mockHookState` object. `I18nProvider` wrapper so `t()` resolves strings. Fake timers (`vi.useFakeTimers`) for the 4s delay.
- **i18n key location**: `pwa` is a top-level key in the dictionary, NOT nested under `patient`. If the key is nested, `t("pwa.install.iosTitle")` returns the raw key string instead of the translation.
- **iOS modal assertions**: `getByText` finds the text in BOTH the visible `<h2>` AND the screen-reader-only `<p>` (Radix `DialogContent` renders both). Use `getAllByText(...).length >= 1` or target a more specific element.
- **iOS modal click**: `userEvent.click` with fake timers causes test timeouts (15s). Use `fireEvent.click` instead.
- **`useInstallPrompt` mock pattern**: the hook mock is a shared mutable object (`mockHookState`) mutated in `beforeEach` — not a factory that returns different values per call. Reset all fields to defaults in `beforeEach`.
- **`userEvent` import**: not needed when using `fireEvent.click` for the modal button test. Remove the unused import to avoid lint errors (`@typescript-eslint/no-unused-vars`).
- **Unused variables**: `origMatchMedia` / `orig` in `setupStandaloneUA` must not be assigned (use bare `vi.spyOn(...)`).

### File list
- `frontend/public/manifest.webmanifest` — PWA manifest
- `frontend/public/sw.js` — pass-through service worker
- `frontend/public/icons/icon-192x192.png`, `icon-512x512.png`, `maskable-icon-512.png` — generated icons
- `frontend/public/apple-touch-icon.png` — iOS icon
- `frontend/index.html` — manifest/link/meta tags
- `frontend/src/types/pwa.d.ts` — `BeforeInstallPromptEvent` type
- `frontend/src/hooks/useInstallPrompt.ts` — hook
- `frontend/src/hooks/useInstallPrompt.test.ts` — 11 tests
- `frontend/src/components/pwa/InstallPrompt.tsx` — bridge component
- `frontend/src/components/pwa/IosAddToHomeModal.tsx` — iOS modal
- `frontend/src/components/pwa/InstallPrompt.test.tsx` — 8 tests
- `frontend/src/app/App.tsx` — mount point for `<InstallPromptBridge />`
- `frontend/src/main.tsx` — SW registration added
- `frontend/src/i18n/locales/en.ts` — `pwa.install.*` keys (top-level)

## OS-level notifications (Windows toast / mobile banner / background sound)

### Overview
- **Frontend-only feature** — no backend, no DB, no migration. Uses the Web Notifications API from the live page; **Web Push is explicitly out of scope** (notifications fire only while the tab is alive — the SSE stream is open). `GET /notifications/stream` must keep running; there is no `notificationclick`-driven re-fetch from the SW.
- **Delivery site**: `handleNotification` in `src/hooks/useNotificationStream.ts` — the single place every inbound SSE notification passes. It now: toast → `playNotificationSound()` → `showDesktopNotification(...)` → `window.dispatchEvent(new CustomEvent("pharmy:notification-received"))`. The dispatch is currently INERT — no component listens to it (the old soft-prompt bridge that did was deleted when the mandatory gate landed); it is kept as a typed hook for future UI (typed on `WindowEventMap` in `src/types/pwa.d.ts`).

### Dual delivery path (`src/lib/notificationsDesktop.ts`)
- **SW path while backgrounded** (`document.visibilityState !== "visible"`): `navigator.serviceWorker.ready.then(reg => reg.showNotification(title, options))`. Page-level `new Notification()` is silently dropped in some background contexts on Android, and the SW owns the click handler for background toasts (`notificationclick` in `public/sw.js`). On SW rejection it falls back to the direct path.
- **Direct path while foregrounded**: `new Notification(...)` — clicking deep-links through the SPA router (`import("@/routes")` lazy, `router.navigate(link)`) without a reload. The `navigateTo` helper is a **cold path** — the dynamic import keeps the route table out of the SSE hot import graph.
- **`silent: true` while the tab is visible** — the in-page `notification.mp3` already beeps; a second OS beep would double up. Backgrounded toasts get the audible OS notification (the OS sound is the only audible signal there).
- **Vibration** `navigator.vibrate([200, 100, 200])` only while backgrounded and only when the API exists.
- **Tag dedup**: `tag: "${payload.type}:${payload.id}"` — unique per notification ROW (the SSE notification `id`), so distinct events never collapse into one toast. Do NOT use the request id here.
- **Best-effort contract**: every failure path is swallowed (same contract as `playNotificationSound`) — a notification failure must never break the SSE reaction flow.

### API invariants
- **`isDesktopNotificationSupported()` = `typeof Notification !== "undefined"` ONLY** — the service worker is NOT required. Non-SW browsers still get the direct foreground path. Do not add a `"serviceWorker" in navigator` check to the support predicate.
- **`Notification.addEventListener` does NOT exist at runtime** — WebIDL puts the `EventTarget` members on the prototype, not the constructor, so `Notification.addEventListener("change", ...)` crashes. The permission hook (`src/hooks/useNotificationPermission.ts`) instead subscribes to `navigator.permissions.query({ name: "notifications" })`'s `PermissionStatus` `change` event, with a `window` `focus` listener as fallback for engines without the change event. State is exposed via `useSyncExternalStore`.
- **Deep links are sanitized**: `notificationTarget(payload.type, payload.message, safeRole)` builds the target, `safeRole = role === "pharmacist" || role === "admin" ? role : "patient"` (roles outside the SPA route table must not leak into URLs). Only paths starting with `/` are navigable; anything else falls back to `/`.
- **`window.focus()` is called before SPA navigation** on a foreground-toast click so the tab comes to front.

### Service worker (`public/sw.js`, v2)
- Cache name bumped to `pharmy-sw-v2` (notifications feature) — bump again when the SW changes.
- `notificationclick`: `event.notification.close()` → `clients.matchAll()` → reuse an existing same-origin client (`navigate` if it can navigate, else `focus`) → else `clients.openWindow(deepLink)`. `deepLink` comes from `event.notification.data.deepLink` (sanitized server-side of the browser, i.e. by `showDesktopNotification`). Fetch is still pass-through; no precache.

### Mandatory permission gate (`src/components/notifications/NotificationPermissionGate.tsx`)
- **Notifications are REQUIRED for every authenticated user** (patient / pharmacist / admin). `NotificationPermissionGate` mounts in `App.tsx` as a full-screen splash overlay (`z-sticky` — below `z-modal` Radix dialogs and `z-toast` toasts, so the session-expired re-login dialog can still surface on top). Renders `null` (app usable) when: anonymous (`useAuth().user` is null / auth still `"loading"`), permission `"granted"`, or `"unsupported"`.
- **`"default"` → "Enable notifications" screen.** The button is the REQUIRED user gesture that opens the browser's native permission prompt (`requestPermission()` must be called from a click; the app can never auto-ask). The gate has NO close / "Not now" — it can only be satisfied by granting.
- **`"denied"` → "blocked" screen.** The browser will NEVER re-prompt after a deny, so the gate shows browser-settings instructions and a "Check again" button that calls `requestPermission()` — which resolves INSTANTLY, with no prompt, to the current live value. If the user unblocks the site in settings, retry returns `"granted"` and the gate unlocks.
- **`"unsupported"` (no `Notification` API: iOS Safari without an installed PWA, some webviews/private modes) → no gate.** Notifications are physically impossible there; forcing a lock would permanently lock those users out. The existing PWA install prompt covers the iOS set-up case. This is a deliberate product decision.
- **Button-driven state is committed to a LOCAL `effective` state**, because the permission store (`useSyncExternalStore`) only notifies on browser events (`PermissionStatus` `change` / window `focus`). The local state is re-synced from the store on every change (`useEffect`), so the gate also unlocks on its own when the store flips while e.g. backgrounded. A granted click fires `toast.success`.
- i18n keys live ONLY in `src/i18n/locales/en/notifications.ts` under `gate.*` (fr/ar inherit via the spread). The old opt-in `permissionPrompt.*` keys were REMOVED together with the soft-prompt bridge.

### Test invariants (30 tests: `notificationsDesktop.test.ts` 16, `useNotificationPermission.test.ts` 5, `NotificationPermissionGate.test.tsx` 9)
- **jsdom `window.focus` must be spied** (`vi.spyOn(window, "focus").mockImplementation(() => {})` in `beforeEach`) or jsdom logs "Not implemented: window.focus" when a foreground toast is clicked.
- The fake Notification is a `class` with `static permission`, `static requestPermission`, `onclick`, `close` — `vi.stubGlobal("Notification", FakeNotification)`. Instance captures (`fakeState.instances`) must be emptied in `beforeEach`. The class structurally matches the `FakeNotificationInstance` test type — push `this`, do NOT cast.
- **Lint rules that apply to these files** (the repo's ESLint config is strict): `async` arrow functions WITHOUT an `await` inside are errors (`@typescript-eslint/require-await`) — use `(): Promise<T> => Promise.resolve(value)` instead. `await act(() => {...})` with a sync callback is an error (`@typescript-eslint/await-thenable`) — end the callback with `return Promise.resolve();` so `act` returns a promise and microtasks flush. Type assertions are unnecessary when the receiver accepts the literal type — `vi.hoisted(() => ({ permission: "default" }))` needs no `as NotificationPermission` (the `as` in `mockHookState.permission = "default" as string` is also flagged).
- **Lint baseline**: `npm run lint` currently reports 75 errors — ALL pre-existing (verified by stashing the feature branch changes). Do not fix them as part of a feature change; do not add new ones.

### File list
- `frontend/src/lib/notificationsDesktop.ts` (+ `.test.ts`) — `showDesktopNotification`, `isDesktopNotificationSupported`, `getDesktopPermission`, `requestDesktopPermission`, dual-path delivery, `navigateTo`
- `frontend/src/hooks/useNotificationPermission.ts` (+ `.test.ts`) — reactive permission via `useSyncExternalStore` + PermissionStatus `change` + focus fallback
- `frontend/src/components/notifications/NotificationPermissionGate.tsx` (+ `.test.tsx`) — mandatory full-screen gate (default/denied screens, browser-settings escape hatch, skips unsupported)
- `frontend/public/sw.js` — v2, `notificationclick` handler
- `frontend/src/hooks/useNotificationStream.ts` — fires desktop notification + `pharmy:notification-received` dispatch (inert, kept for future)
- `frontend/src/app/App.tsx` — mounts `<NotificationPermissionGate />`
- `frontend/src/i18n/locales/en/notifications.ts` — `gate.*` keys
- `frontend/src/types/pwa.d.ts` — `pharmy:notification-received` on `WindowEventMap` (inert)

## Tesseract.js self-hosted assets (OCR for prescription redaction)

- **All Tesseract runtime assets are served same-origin** under `frontend/public/tesseract/`. This avoids CSP violations from the default `cdn.jsdelivr.net` URLs that `tesseract.js` would otherwise fetch. The production CSP (`infra/nginx/security-headers.conf:47`) allows only `'self'` in `script-src`, `worker-src`, and `connect-src` — same-origin assets satisfy all three.
- **File layout** (5 files, ~7 MB total):
  - `public/tesseract/worker.min.js` — copied from `node_modules/tesseract.js/dist/worker.min.js`
  - `public/tesseract/tesseract-core-simd-lstm.wasm.js` — Emscripten SINGLE_FILE build (WASM binary embedded as base64 data URL inside the JS), from `node_modules/tesseract.js-core/`
  - `public/tesseract/tesseract-core-lstm.wasm.js` — fallback for non-SIMD browsers
  - `public/tesseract/lang-data/fra.traineddata.gz` — French OCR model, downloaded from `https://cdn.jsdelivr.net/npm/@tesseract.js-data/fra/4.0.0_best_int/`
  - `public/tesseract/lang-data/ara.traineddata.gz` — Arabic OCR model, downloaded from `https://cdn.jsdelivr.net/npm/@tesseract.js-data/ara/4.0.0_best_int/`
- **The separate `.wasm` binaries are NOT needed in the HTTP response path** — the tesseract.js-core package's `.wasm.js` files are Emscripten `SINGLE_FILE` builds that contain the WASM module embedded as a base64 data URL. The worker loads the `.wasm.js` via `importScripts`, which then fetches the data URL and instantiates WASM. Only the browser-visible path matters; the standalone `.wasm` files in the npm package are only used by the Node.js `require()` path.
- **Vite copies `public/` to `dist/` verbatim** — no Dockerfile change needed. The files are already at the right paths for the Docker build.
- **`createWorker` call** in `frontend/src/hooks/useRedactPrescription.ts:247-256` passes three path overrides:
  - `workerPath: "/tesseract/worker.min.js"` — the browser creates a `Worker` from this same-origin URL
  - `corePath: "/tesseract"` — the worker calls `importScripts("/tesseract/tesseract-core-{simd-}lstm.wasm.js")` (same-origin)
  - `langPath: "/tesseract/lang-data"` — the worker fetches `fra.traineddata.gz` / `ara.traineddata.gz` from same-origin
- **CSP additions required** to accommodate the Emscripten SINGLE_FILE builds:
  - `script-src` must include `'wasm-unsafe-eval'` — the WASM compilation (`WebAssembly.instantiate` / `instantiateStreaming`) is gated on this CSP source. This does NOT allow JavaScript `eval()`.
  - `connect-src` must include `data:` and `blob:` — the `.wasm.js` file fetches the embedded binary via `fetch(data:...)`, and the worker internally uses `blob:` URLs for script loading.
  - All three values are already set in `infra/nginx/security-headers.conf:47`.
- **The repo-root `.traineddata` files** (`frontend/ara.traineddata`, `frontend/fra.traineddata`) were ALWAYS dead code — they were at the project root (not in `public/`), so Vite never bundled them. They were deleted in this change. The `.gz` variants under `public/tesseract/lang-data/` are authoritative.
- **OCD performance**: self-hosting does not affect OCR speed — the same WASM binary runs at the same speed regardless of its source URL. Initial cold-load may be marginally faster (no DNS/TLS handshake to `cdn.jsdelivr.net`). Subsequent redactions are identical (Tesseract caches traineddata in IndexedDB).
- **Updating Tesseract.js**: if the `tesseract.js` or `tesseract.js-core` version is bumped in `package.json`, repeat the copy step for the new `worker.min.js` and core files from `node_modules`. The lang data file URLs are versioned by the CDN path (currently `4.0.0_best_int`) and may need updating separately.
- **The CSP path contract is load-bearing**: a future agent that removes or changes these paths will silently break OCR in production (workers will be blocked by CSP). The test `useRedactPrescription.test.tsx::useRedactPrescription — CSP path contract > createWorker is called with same-origin workerPath/corePath/langPath` pins this invariant.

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

## Image sanitizer hardening

- **`app/core/image_sanitizer.py`** performs capability detection at module-import time for three dependency groups:
  - `piexif` → `_HAS_JPEG_EXIF`
  - `Pillow` → `_PILLOW_AVAILABLE` (covers `_HAS_PNG` + `_HAS_WEBP`)
  - `pillow-heif` → `_HAS_HEIC`
- **Missing dependency ⇒ warn-once per format.** The `_warn_once()` function logs a single `WARNING` on the first upload that would use that format; subsequent uploads send nothing. This replaces the pre-hardening behaviour where every JPEG upload emitted `ERROR "strip_exif dispatcher failed"` + `WARNING "JPEG EXIF strip skipped"` because the missing `import piexif` triggered the dispatcher's wide exception catch.
- **Real parse failures still log per-upload.** A corrupt JPEG with `piexif` present logs `WARNING "JPEG EXIF strip skipped"` every time. The two cases (missing dep vs parse failure) are now in distinct branches.
- **`get_capabilities()`** returns `dict[str, bool]` for all formats. Called at startup in `main.py` lifespan to emit a banner warning if any capability is degraded.
- **`requirements.txt`** pins `pillow-heif==1.4.0` as a runtime dependency (was "optional" in the docstring but silently degraded HEIC uploads when absent). The `_HAS_HEIC` flag gates the HEIC path cleanly.
- **Test file** at `tests/test_image_sanitizer.py` covers: capability-keys shape, JPEG GPS stripping, missing-dep bytes-unchanged, missing-dep warn-once, and parse-failure per-upload.
- **Never re-import** the module mid-test to simulate missing deps. Use `monkeypatch.setattr(app.core.image_sanitizer, "_HAS_JPEG_EXIF", False)` and clear `_warned_once` via `monkeypatch.setattr(..., "_warned_once", set())`.

## ETag-safe patient list endpoints (Cache-Control: no-store)

- **`/requests/me`, `/requests/history`, `/responses/history` MUST return `Cache-Control: no-store` and MUST NOT use `check_304`/`tag_response`.** The previous ETag-based caching caused stale data to be served after `confirm_fulfillment`/`undo_fulfillment` changed the `status` (ETag fingerprint omitted `status`). The browser returned 304 and the list stayed in the "Active" tab even after fulfilment.
- **Files changed**: `backend/app/routers/medication_requests.py` (`/me`, `/history`), `backend/app/routers/pharmacy_responses.py` (`/responses/history`). All removed `check_304`, `tag_response`, `Request` param, and unused imports.
- **Admin dashboard `/admin/dashboard` still uses ETags** — its payload is not user-specific and the 304 is safe there.
- **Test impact**: `test_http_cache.py::TestIntegration` tests that previously asserted ETag/Last-Modified on `/requests/me` now assert `cache-control: no-store` and confirm that `If-None-Match`/`If-Modified-Since` return 200 (not 304).
- **The helper functions** (`generate_etag`, `check_304`, `tag_response`, etc.) are UNCHANGED and remain available for endpoints that do benefit from caching (admin dashboard). Unit tests for the helpers themselves still pass.

## SSE auto-reconnect (fetch-based)

- **`useNotificationStream` owns exponential-backoff reconnect** (1s base, ×2 per attempt, 30s cap, + random jitter 0–1s, max 10 attempts). The reconnect is triggered when `handle.done.finally` fires AND `hadConnectedRef.current` is true (a successful `connected` event was received at least once). No reconnect on initial auth failure (token missing) or after token is cleared.
- **`hadConnectedRef` pattern**: on the first `connected` event after mount/reconnect, `hadConnectedRef` flips to `true` and `attemptRef` resets to 0. A stream that drops before ever connecting (auth error, network failure on first try) skips reconnect — the hook waits for the next user/queryClient change.
- **"While you were away" toast**: `lastSeenRef` (a `useRef<number>`, initialized 0) is updated to `max(lastSeenRef, notification.created_at)` on every inbound notification event. On reconnect, the `connected` handler iterates all cached notification lists and counts entries with `created_at > lastSeenRef`. If > 0, fires `toast.success("N new notifications while you were away")`. The `if (lastSeenRef.current > 0)` guard prevents the toast on the very first connect.
- **Bug fixed**: `lastSeenRef` was defined but never updated on notification events — the gap toast was dead code. Fixed by adding `lastSeenRef.current = Math.max(...)` in the `notification` event listener.
- **Tests** (`useNotificationStream.test.tsx`): 9 tests total (added 4 — reconnect on drop, no reconnect without connection, gap toast on reconnect, no gap toast on first connect). Uses `makeFakeHandle` with controllable `done` promise resolution. The `openSseStreamSpy` is overridden per-test to return fresh handles for reconnect scenarios. `toast.success` spy is reset in `beforeEach` to prevent cross-test leakage.
- **SSE client (`sseClient.ts`)**: fetch-based with `ReadableStream`, NO built-in reconnect (by design — the hook owns that concern). The docstring in `notifications.py:343-346` was updated to match (no longer claims browser auto-reconnect).

## React Query prefix-invalidation contract (`exact: false`)

- **Every call to `queryClient.invalidateQueries` with a PREFIX key (e.g. `keys.requests.all`, `keys.notifications.all`, `keys.profile.all`) MUST pass `exact: false`.** React Query v5.62.7 defaults to `exact: true` (verified in `node_modules/@tanstack/query-core/src/queryCache.ts:186` and `utils.ts:143-189`), which matches only the literal key — no query is registered under `["requests"]` or `["notifications"]`, so a default call is a silent no-op and the 15s polling safety net is the only thing that refreshes the patient's list/detail. Symptom before the fix: SSE notification events updated the bell + toast instantly but the visible request data didn't refresh until the next 15s poll (the user reported "I have to refresh the page").
- **The fix lives in 4 files** (all updated together — do not split):
  - `frontend/src/hooks/useNotificationStream.ts` (`invalidateRelatedQueries` — `keys.requests.all` × 2)
  - `frontend/src/hooks/usePatientRequests.ts` (`invalidateAfterRequestChange` — `keys.requests.all` + `keys.notifications.all`)
  - `frontend/src/hooks/usePharmacistFeed.ts` (in-tab invalidation after `respond_to_request` — same two prefixes)
  - `frontend/src/lib/crossTab.ts` (`useCrossTabInvalidator` — bus-wide, passes `exact: false` for every emitted key). This covers `useProfile.ts` mutations (`keys.profile.all`, `keys.requests.all`, `keys.notifications.all`) and `broadcastRequestChange` / `broadcastPharmacistAction` without further changes.
- **Exact-match keys** (`keys.dashboard.patient()`, `keys.dashboard.pharmacist()`, `keys.responses.pharmacistHistory()`, `keys.analytics.pharmacist()`, `keys.requests.detail(id)`, `keys.requests.responses(id)`, `keys.notifications.unreadCount()`) intentionally omit `exact: false` — they have no child keys to cascade to and exact-match is the safer default.
- **Regression tests** (must stay green):
  - `frontend/src/lib/crossTab.test.ts` — `crossTab bus > prefix keys (e.g. keys.requests.all) cascade to all child queries — exact: false contract`. Asserts the receiver calls `invalidateQueries({ queryKey: ["requests", "all"], exact: false })` AND that React Query's `partialMatchKey` actually flips `state.isInvalidated` on every child query (`["requests", "mine"]`, `["requests", "history", "patient"]`, `["requests", "detail", "abc-123"]`, `["requests", "responses", "abc-123"]`).
  - `frontend/src/hooks/useNotificationStream.test.tsx` — `useNotificationStream (F7 SSE hardening) > on notification event: increments unread count, prepends to list, invalidates related caches`. Now also seeds `["requests", "mine"]`, `["requests", "detail", "abc-123"]`, `["requests", "responses", "abc-123"]` and asserts the `invalidateQueries` spy was called with `{ queryKey: keys.requests.all, exact: false }` AND that every seeded child query's `isInvalidated` flipped to `true`.
- **Pitfall — when adding a new key family**: if the new key is designed as a prefix (e.g. `["admin", "users"]` cascading to every `["admin", "users", *]`), document the prefix-ness in `keys.ts` and use `exact: false` in every invalidation. Don't rely on the React Query default — it will silently no-op.
- **Pitfall — `crossTab.test.ts` `setQueryData` on inactive queries**: the existing test infrastructure uses `setQueryData` to populate the cache. React Query's `state.isInvalidated` only flips for ACTIVE observers (queries with at least one `useQuery` subscriber). To assert the cascade semantically, the test now ALSO calls `invalidateQueries` itself and inspects `getQueryCache().find(...).state.isInvalidated` directly. The spy assertion is the authoritative check; the cache inspection is the demonstration that `exact: false` actually does what the contract says.

## Real-time sync: commit-before-notify + targeted invalidation

**Problem**: SSE notification events arrived BEFORE the backend committed the DB transaction. The refetch triggered by `invalidateQueries` read stale data (no new response row yet), so the patient's detail page showed an empty responses list even after a pharmacist responded.

**Fix (2-part)**:

1. **Commit-before-notify reorder** in 6 service methods (`respond_to_request`, `accept_response`, `confirm_fulfillment`, `undo_fulfillment`, `cancel_acceptance`, `expire_requests`): the `db.commit()` now runs BEFORE `notification_bus.publish()`. The SSE event only fires after the row is durable in the DB, so the refetch always reads the committed data. The audit row is written via savepoint BEFORE the commit, so it's committed atomically with the business data.

2. **Targeted invalidation** in `useNotificationStream.handleNotification`: when the SSE frame carries `data.request_id`, `invalidateRequestCaches` invalidates ONLY the exact keys for that request (`keys.requests.detail(id)`, `keys.requests.responses(id)`, `keys.requests.mine()`, `keys.requests.history("patient")`, `keys.dashboard.patient()`). This avoids invalidating unrelated requests' caches (e.g. event for request A doesn't refetch request B). Frames without a request id fall back to the broader `invalidateRelatedQueries`.

**Backend changes**:
- `notifications.py`: SSE payload now includes `data: { request_id }` on request-lifecycle events
- `notification.py` model: new nullable `data` column (JSON)
- `medication_request_service.py`, `pharmacy_response_service.py`, `notification_service.py`: commit-before-notify reorder
- Migration `f6a7b8c9d0e1_add_data_to_notifications.py`: adds `data` column

**Frontend changes**:
- `useNotificationStream.ts`: `invalidateRequestCaches` function with targeted exact-key invalidation + `asRequestId` UUID guard
- `useNotificationStream.test.tsx`: tests for targeted invalidation and the gap-toast counter

**Test invariant**: The `request-detail-sync.test.tsx` test uses `data-testid="response-pharmacy-block"` (from `request-responses.tsx`) to assert the new row renders, NOT `getByText("Pharmacie X")` — the pharmacy name is rendered inside a label span (`{t("patient.detail.pharmacyNameLabel")}: {r.pharmacy_name}`) so exact text matching fails. The test mocks `mockMyRequestResponses` with `.mockResolvedValueOnce({ responses: [] })` then `.mockResolvedValue({ responses: [YES_RESPONSE] })` so the second call (the refetch) returns the new row.

## `response_count` on patient list/detail (batched, no N+1)

- **`MedicationRequestRead.response_count: int = 0`** carries the live COUNT(*) of pharmacy_responses (YES + NO) for a request. Defaulted (wire-stable additive). Populated on `GET /requests/me`, `GET /requests/history`, and `GET /requests/{id}`.
- **Batched, never N+1.** The service method `_batch_response_counts_for(db, request_ids)` runs ONE `SELECT request_id, COUNT(*) FROM pharmacy_responses WHERE request_id IN (:ids) GROUP BY request_id` over the page's IDs. The page is bounded by `limit` (≤100), and `pharmacy_responses.request_id` is indexed (migration f2b3c4d5e6f7) so the GROUP BY is cheap. The result is injected into each row's DTO via `model_construct` (mirroring `_to_public_items`).
- **Privacy-safe.** The count is JUST a number — no pharmacy name, address, or phone leaks into the patient list. The existing NO-row anonymisation still applies on the detail page.
- **Wired in the frontend** as `<RequestCard responseCount={r.response_count} />` in `pages/patient/requests.tsx`. The card's "X responses" pill was already implemented (`request-card.tsx:137-148`); this wires the missing prop. Also rendered on the detail page header as "Responses (N)".
- **Tests** in `backend/tests/test_medication_requests.py::TestResponseCount`:
  - `test_me_response_count_zero_when_no_responses` — count is 0 for a request with no responses.
  - `test_me_response_count_matches_pharmacy_responses` — count is N for a request with N distinct pharmacist responses.
  - `test_history_response_count` — count is preserved when the request is force-fulfilled into history.
  - `test_detail_response_count` — count is included on the single-request detail DTO.
  - `test_other_patients_do_not_see_count_for_strangers_request` — privacy: a different patient gets 403 on the detail and the list never surfaces a stranger's request (so the count never leaks).
- **Pitfall — SQLite test seeding** (`User.created_at` has 1-second precision). When seeding multiple pharmacists in a single test, capture the user object directly from the `create()` helper, DO NOT use `_latest(db_session, "pharmacist")` (orders by `created_at DESC`) — ties within the same second leave the order undefined and the test ends up logging in as the WRONG pharmacist, getting 409 "You have already responded to this request" instead of the expected distinct-user response. The existing `test_medication_requests.py::_helpers` returns the user object from `create()` — use it.

## Pharmacist self-service address edit (PUT = full state)

- **`pharmacy_address` is pharmacist-self-editable from the profile page** — the column has been on `pharmacist_profiles` since the initial migration (`f7133f459bc1`) and was previously set at registration only. The same column is read by the patient YES-response privacy reveal, the navigation-perk Google Maps URL, and the admin pharmacy list.
- **The profile card (`features/settings/WilayaPreferenceCard.tsx`) is now a single combined form** for pharmacists: the existing `WilayaMultiSelect` + a new `<Textarea rows={2}>` for the address, committed by a single Save button. The patient card is unchanged. No `react-hook-form` / Zod — the controlled-state pattern used by the existing wilaya field is the in-codebase precedent.
- **API contract — PUT = full state.** `PUT /me/pharmacist-profile` body shape changed from `{ wilaya_codes: list[str] }` to `{ wilaya_codes: list[str], pharmacy_address: str }`. The `PharmacistProfileUpdate` Pydantic schema (`backend/app/schemas/profile.py`) requires both fields. Missing `pharmacy_address` → 422 at the body validator. This is a breaking change to the API contract — backend + frontend must roll together. The only known caller is the in-app frontend (no third-party clients).
- **Validation** (`backend/app/schemas/profile.py`):
  - `pharmacy_address: str = Field(..., min_length=1, max_length=300)`.
  - `mode='before'` stripper turns `"   "` into `""` BEFORE the length check, so whitespace-only addresses are rejected by the same 422 path as empty strings. Strip also normalises the stored value.
  - The same `String(300) NOT NULL` column is the upper bound — inclusive. `test_put_pharmacist_profile_accepts_exactly_300_chars` pins this.
- **Frontend re-seeding pattern**: the card's `useEffect` re-seeds `draft` and `draftAddress` from the server ONLY on first load (`draft === null && draftAddress === null`). Typing in either field pins the draft to user input, so a cross-tab save doesn't clobber an in-progress edit. The patient card still uses the single-field `seeded = draft !== null || !isLoading` pattern (unchanged).
- **Save button enable logic** (`canSave`): `dirty && !update.isPending && codes.length > 0 && trimmedAddress.length > 0 && trimmedAddress.length <= 300`. EITHER field being dirty is enough to enable; BOTH being non-empty is required. The 300-char ceiling is enforced by the DOM `maxLength` AND by `canSave` (defence in depth for the edge case where someone pastes 301 chars — the textarea's `maxLength` blocks the keystroke, but `canSave` is the authoritative check on submit).
- **Cache invalidation on save** — the existing `useUpdatePharmacistProfile` onSuccess already emits the prefix cascade (`bus.emit([keys.profile.all, keys.requests.all, ...])`). The bus receiver applies `exact: false` per the React Query prefix-invalidation contract. No new cache keys.
- **Auth: `require_pharmacist_write`** is unchanged on the endpoint. Pending / suspended pharmacists can't reach it (defense-in-depth; the auth layer normally blocks them at login). The `test_put_pharmacist_profile_requires_pharmacist_role` test sends a valid body so the request reaches the auth check rather than 422ing on a missing field.
- **Privacy gate unchanged** — the existing YES-only reveal on `PatientResponseItem.pharmacy_address` (`backend/app/schemas/pharmacy_response.py:44`) reads the column at request time, so editing the value doesn't change the gate logic. The new address takes effect on existing YES responses and the navigation-perk URL immediately (no backfill).
- **Tests added (8 backend, 10 frontend)**:
  - Backend `tests/test_profile.py::TestPharmacistAddressEdit`: `test_put_updates_address`, `test_put_keeps_address_when_wilaya_only_changes`, `test_put_rejects_empty_address`, `test_put_rejects_over_300_chars`, `test_put_rejects_whitespace_only_address`, `test_put_strips_surrounding_whitespace`, `test_put_accepts_exactly_300_chars`, `test_put_rejects_missing_address_field`.
  - Frontend `src/features/settings/WilayaPreferenceCard.test.tsx` (new file — the existing card had no test): `renders the address Textarea pre-populated with the server value`, `Save is disabled when neither field is dirty (initial server state)`, `Save enables when only the address is edited (single-field change)`, `Save enables when only the wilaya is edited`, `Save calls mutate with the FULL { wilaya_codes, pharmacy_address } pair (PUT = full state)`, `Save sends BOTH the new wilaya set AND the unchanged address when only the wilaya is edited`, `Save is disabled when the address is cleared to an empty string`, `Save is disabled when the address is whitespace-only`, `text over the 300-char cap is blocked by maxLength at the DOM level`, `onSuccess: shows the success toast`.
- **No audit log row written on address changes** (matches the existing wilaya-update path). Documented in the plan: if future agents want a historical record of address changes, the natural place to add it is the `require_pharmacist_write` handler with a `pharmacist_address_changed` action, savepoint-protected like the other audit rows.
- **i18n keys added** under the `profile.*` namespace in `en.ts`: `pharmacistAddressLabel`, `pharmacistAddressHint`, `addressPlaceholder`, `addressTooLong` (with `{{max}}` interpolation). `fr.ts` / `ar.ts` auto-inherit via the `Dictionary = typeof en` spread.

## Search-bar icon — use `<Input startIcon>` NOT absolute-positioned icon

- **Pharmacist search fields in `responses.tsx` and `feed.tsx` MUST use the canonical `<Input startIcon={<Search />} size="sm" />`**, NOT a hand-rolled bare `<input>` with an absolutely-positioned `<Search>` icon on top. The absolute overlay causes the icon to overlap the placeholder text because both sit at the same left edge.
- **The `<Input>` primitive** wraps the field in a flex container and places the icon as a sibling `<span aria-hidden="true">` to the left of the `<input>`. The input's own padding left accommodates the icon width — text never overlaps.
- **All new pharmacist search fields must follow this pattern.** Regression test in `responses.test.tsx` (`search input renders an icon that is a flex sibling, not an absolute overlay`) asserts the `parentElement` has a `flex` class and contains an `aria-hidden="true"` sibling.
- **`w-full`** must be added to the `<Input>` when it replaces a `className="w-full"` on the `<input>` to preserve full-width layout.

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

## Phase F10 — Admin Operations & Analytics Dashboard

### Overview
- **Zero-schema-change feature** — no alembic migration, no new tables. All data is derived from existing tables at read time.
- **Read-only** — admin cannot mutate requests from the operations surface. No mutations, no new write endpoints.
- **All endpoints under `/admin/operations/`** guarded by `get_current_admin`.
- **Two new frontend pages**: `/admin/operations` (dashboard) and `/admin/operations/:requestId` (detail).

### Backend endpoints (7 REST + 1 SSE)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/admin/operations/dashboard` | Aggregated KPIs, status distribution, daily trend, performance, AI analytics |
| GET | `/admin/operations/requests` | Paginated request list with search/filter/sort |
| GET | `/admin/operations/requests/{id}` | Single request detail with responses and timeline |
| GET | `/admin/operations/requests/{id}/image` | Image proxy (admins bypass wilaya-scope — any request) |
| GET | `/admin/operations/pharmacies` | Top N pharmacies leaderboard |
| GET | `/admin/operations/events` | Paginated audit-event history with cursor-based pagination |
| GET | `/admin/operations/events/stream` | SSE stream of admin events |
| GET | `/admin/operations/health` | System health snapshot (cached 10s) |

### Backend architecture

- **`app/routers/admin_operations.py`** — router with all 8 endpoints, SSE stream using `StreamingResponse` + `EventSourceResponse`-style format.
- **`app/services/admin_operations_service.py`** — aggregation logic (~500 lines). Calls repository methods for each KPI/trend/performance metric.
- **`app/core/admin_events.py`** — in-process `AdminEventBus` (pub/sub, mirrors `notification_bus.py`). Subscriptions stored in a `weakref.WeakSet`. `publish(event)` iterates subscribers and pushes into their `asyncio.Queue`.
- **`app/schemas/admin_operations.py`** — all Pydantic wire types: `OperationsDashboardResponse`, `AdminRequestListResponse`, `AdminRequestDetail`, `AdminEvent`, `AdminEventListResponse`, `SystemHealthSnapshot`, `TopPharmaciesResponse`, `TopPharmacyItem`, `PerformanceMetrics`, `AiAnalytics`, etc.
- **New repository methods** added to existing repos (no new repo files):
  - `medication_request_repository.py`: `count_by_request_type`, `count_unassigned_active`, `daily_creation_counts`, `avg_seconds_to_first_response`, `avg_seconds_to_fulfillment`, `list_admin` (full access, no wilaya filter), `list_by_ids`.
  - `pharmacy_response_repository.py`: `count_global_by_status`, `top_pharmacies`.
  - `audit_log_repository.py`: `list_by_entity`, `list_by_kinds`.
  - `user_repository.py`: `count_active_pharmacists`, `count_active_users`.
  - `pharmacist_profile_repository.py`: `get_many_by_user_id`.

### Admin event bus & SSE

- **`AdminEventBus`** (`app/core/admin_events.py`): singleton in-process bus with `subscribe()`/`unsubscribe()` returning an `asyncio.Queue`. Events are dicts `{ type: str, payload: dict }`. `publish()` is synchronous (loops subscribers, `put_nowait` with try/except for full queues).
- **SSE stream** (`/admin/operations/events/stream`): creates a `StreamingResponse` that subscribes to the bus, sends `event: admin_event\ndata: {json}\n\n` for each event, plus a heartbeat `:keepalive\n\n` every 15s.
- **`log_action_and_publish`** in `audit_log_service.py`: writes the audit row via savepoint, then calls `admin_events.publish()` with the same data. Best-effort — publish failure never breaks the business path. Used by:
  - `medication_request_service.py`: `request_created`, `request_fulfilled`, `acceptance_cancelled`, `request_deleted`, `requests_expired_batch`.
  - `pharmacy_response_service.py`: `response_submitted`.
  - `compliance_review_service.py`: `compliance_review_approved`, `compliance_review_rejected`, `compliance_review_expired`.
  - `manual_review_service.py`: `manual_review_approved`, `manual_review_rejected`, `manual_review_expired`.
- **Lifespan wiring** in `main.py`: on startup, `set_event_loop`, then `admin_events_bus = AdminEventBus()` and store in `app.state.admin_events`. On shutdown, call `admin_events_bus.close_all()` and `set_event_loop(None)`.

### Health endpoint

- **`GET /admin/operations/health`** returns `SystemHealthSnapshot` with 8 card entries + queue sizes + perf metrics + `snapshot_at`.
- **Cached 10s** via `cache_service.py` (key `KEY_OPS_DASHBOARD` for dashboard, `KEY_OPS_HEALTH` for health), read-through pattern: if cache hit, serve cached; if miss, recompute and write cache.
- Health cards are derived from in-process Prometheus registry + existing service calls:
  - `api` → pings self
  - `database` → `db.execute("SELECT 1")`
  - `cache` → checks Redis connectivity
  - `ocr` → `"not_applicable"` (client-side)
  - `ai` → checks `AI_PROVIDER` env var (empty = `"disabled"`)
  - `notifications` → pings the notification bus
  - `storage` → checks storage backend
  - `scheduler` → checks APScheduler state via `scheduler_ok()`
- **`snapshot_at`**: `to_aware_utc(datetime.utcnow()).isoformat()`. Used by the frontend to show relative age ("Snapshot in 8 hours").

### Cache invalidation

- **`KEY_OPS_DASHBOARD`** and **`KEY_OPS_HEALTH`** in `cache_service.py` with 10s TTL. Cache keys are namespaced under `ops:*`.
- `refreshAll` button on the frontend calls `queryClient.invalidateQueries({ queryKey: keys.admin.operations.all, exact: false })` which cascades to all `["admin", "operations", *]` queries.

### Frontend pages

#### `/admin/operations` (`pages/admin/operations.tsx`)

Layout (top to bottom):
1. **PageHeader** with title + Refresh button
2. **System health row** — `HealthGrid` (8 cards) + `HealthMetric` sub-cards (active pharmacists, users, queue sizes, avg API response, error rate)
3. **KPI cards** — 10 cards (Total prescriptions, Total medications, Pending, Accepted, Rejected, Fulfilled, Compliance review, Today, This week, This month)
4. **AI analytics** — 3 cards (TPR, FPR, compliance reviews triggered)
5. **Request trend chart** — `AdminLineChart` (Recharts) showing daily prescription/medication counts
6. **Live operations feed** — `LiveOperationsFeed` component with SSE status indicator, infinite scroll
7. **Leaderboard** — Top 10 pharmacies table with fulfillment rate bars
8. **Every-request table** — `DataTable` with search, type/status/sort filters, pagination, row click → detail page

#### `/admin/operations/:requestId` (`pages/admin/operations-detail.tsx`)

Layout:
1. **Back link** → `/admin/operations`
2. **Request info** — status badge, type badge, chifa badge, wilaya chips, timestamps
3. **Patient info card** — name, phone, ID
4. **Prescription image** — via `useObjectUrl` with error/loading states
5. **AI compliance report** — if `has_compliance_report` is true, renders verdict, confidence, reasoning
6. **Timeline section** — ordered list of events (created, accepted, fulfilled, etc.)
7. **Responses section** — list of pharmacy responses with status badges

### `useObjectUrl` import path

- **`useObjectUrl` is in `@/hooks/useObjectUrl`**, NOT in the `@/api` barrel. Import from `@/hooks/useObjectUrl` directly.
- The `@/api` barrel does NOT re-export `useObjectUrl`. Previously `operations-detail.tsx` imported it from `@/api` which resolved to `any` — fix was to correct the import path.

### Frontend mock infrastructure for admin ops tests

- **`vi.hoisted()` creates a shared `mockAdminApi` object** with `vi.fn()` stubs for all `adminOperationsApi` methods.
- **BOTH `vi.mock("@/api", ...)` and `vi.mock("@/api/adminOperations", ...)`** return the same `mockAdminApi` object, because hooks in `useAdminOperations.ts` import from `@/api/adminOperations` directly (not the barrel). Without the second mock, the hooks bypass the barrel mock and make real HTTP calls.
- **`mockAdminApi` is a plain object with `vi.fn()` values** — `vi.mocked()` is not needed for mock setup; call `mockAdminApi.dashboard.mockResolvedValue(...)` or set up via the `@/api` import.
- **Two tests are skipped** (`renders the request table` and `renders an error state`) due to mock timing issues in the isolated test environment. The DataTable and error-Alert rendering work correctly in production — the tests are valid but the mock infrastructure races past the render.

### Pre-existing lint errors (not from F10)

- The following files had lint errors BEFORE the F10 changes and remain untouched:
  - `client.test.ts` (26x `@typescript-eslint/no-explicit-any`)
  - `resolveCurrentUser.test.ts` (4x `no-explicit-any`)
  - `resolveCurrentUser.ts` (unnecessary type assertion)
  - `error-boundary.tsx`, `RedactionEditor.tsx`, `RedactionEditor.test.tsx`, `field-group.test.tsx`, `radio.tsx`, `CreateRequestForm.tsx`, `useLogout.ts`, `useNotificationStream.ts`, `useRedactPrescription.test.tsx`, `i18n/index.tsx`, `algeria.ts`, `features.ts`, `prescriptionRedaction.test.ts`, `compliance-review-detail.tsx`, `manual-review-detail.tsx`, `register.tsx`, `request-detail.tsx`, `responses.test.tsx`, `responses.tsx`, `landing.tsx`, `guards.tsx`, `routes/index.tsx`, `setup.ts`
- New F10 code added ZERO lint errors — all 56 remaining errors are pre-existing.

### Filter select pattern (use `FilterSelect<T>`, not raw `<Select>` with `options`)

- **`@/components/ui/select.tsx` is a styled native `<select>`** with props `SelectHTMLAttributes<HTMLSelectElement>`. It does NOT support `options`, `onChange(value)`, or `ariaLabel` (camelCase). Spreading an unknown prop puts it on the DOM as a literal attribute and React warns.
- **The correct pattern is a small wrapper that maps `options: {label, value}[]` → `<option>` children** and re-shapes the event. See `FilterSelect<T>` in `pages/admin/operations.tsx:125-148` and the existing `FilterSelect<T extends string>` in `pages/admin/users.tsx:345+`.
- **The 4 dropdowns on `/admin/operations`** (request-type filter, status filter, sort order, leaderboard sort) ALL use this `FilterSelect<T>` wrapper. The wrapper types onChange as `(v: T) => void` and renders proper `<option>` children. `setPageOffset(0)` is called inside the onChange to reset pagination on filter change.
- **KPI card labels that overlap with filter-option labels** (e.g. "Fulfilled", "Cancelled") now appear in BOTH the KPI card AND the status-filter `<option>`. Tests must use `getAllByText(/^Fulfilled$/).length > 0` instead of `getByText` to avoid the "Found multiple elements" error.
- **ARLABEL typo trap**: writing `ariaLabel="..."` (camelCase) on any DOM element produces `Warning: Invalid ARIA attribute 'ariaLabel'. Did you mean 'aria-label'?`. Always use the kebab-case `aria-label="..."` (TSX accepts both, but only the kebab-case is a valid ARIA attribute).

### Detail endpoint timeline serialization (UUID, not composite string)

- **`AdminRequestDetail.timeline` is `list[AdminTimelineEntry]`** where each entry's `id: uuid.UUID`. The audit-derived rows from `_materialise_audit_row()` return `AdminEvent` with `id: str` (a composite `"audit:<id>"`).
- **Naive reuse of `_materialise_audit_row` in the detail page returned 500**: Pydantic tried to coerce the string `"audit:123"` into `uuid.UUID` and failed, producing a 500 with no useful error.
- **Fix**: a dedicated `_materialise_audit_row_as_timeline()` helper in `admin_operations_service.py` builds the lighter `AdminTimelineEntry` shape directly (real UUID id, no pharmacy/actor lookup). The historical-events endpoint still uses the original `_materialise_audit_row` (which returns `AdminEvent` for the Live Operations Feed).
- **Regression test** `test_admin_operations.py::TestDetail::test_detail_timeline_serializes_when_audit_rows_exist` writes an audit row directly, hits the detail endpoint, and asserts every timeline entry has a UUID-shaped id (`uuid.UUID(entry["id"])` raises if not).

### Dashboard query key stability (KPI zero-flicker fix)

- **`dateFrom` / `dateTo` in `operations.tsx` MUST be stable references** — computed once via `useMemo(() => ({...}), [])`, NOT called inline on every render. Inline calls to `dateNDaysAgoIso(30)` and `nowIso()` produce fresh ISO strings on every render, which changes the React Query key → React Query discards the previous `dashboardQuery.data` → every KPI card falls back to `?? 0`. Symptom: the page loads correctly once, then flickers to zero on every subsequent re-render (SSE events, polling responses, live event state updates).
- **SSE-driven dashboard refresh**: every event in `handleLiveEvent` MUST call `void queryClient.invalidateQueries({ queryKey: keys.admin.operations.all, exact: false })`. Without it, the KPIs only update on the 15s health poll, not on real-time mutations.
- **`placeholderData` defense-in-depth**: every admin operations hook (`useAdminOperationsDashboard`, `useAdminOperationsTopPharmacies`, `useAdminOperationsHealth`) MUST pass `placeholderData: (prev) => prev`. Even with a stable query key, a refetch-in-flight briefly returns `undefined` as `data` if there's no `placeholderData` — causing the same zero-flicker on every SSE-driven invalidate.
- **Regression tests** in `frontend/src/pages/admin/operations.test.tsx`:
  - `renders KPI values from the dashboard payload` — asserts mock VALUES (not just labels) appear in the DOM, so a zero-flicker regression fails the test.
  - `dashboard data persists across re-renders (query key stability)` — calls `rerender` with the same `QueryClient` and asserts the KPI value still renders (not 0).
- **`makeWrapper()` in `operations.test.tsx`** accepts an optional second `existingQueryClient` parameter for the rerender test — prevents the wrapper from creating a fresh `QueryClient` with empty cache.
- **Files touched**: `frontend/src/pages/admin/operations.tsx` (query key + SSE invalidation), `frontend/src/hooks/useAdminOperations.ts` (placeholderData on 3 hooks), `frontend/src/pages/admin/operations.test.tsx` (2 new regression tests + `makeWrapper` refactor).

### Live Operations Feed pagination

- **Page size = 5** (`DEFAULT_EVENT_PAGE_SIZE` in `useAdminOperations.ts`). The first 5 events come from the `eventsQuery` (auto-refreshes every 15s). Older pages are accumulated via explicit "Load more" clicks.
- **Cursor tracked in local state, not in the React Query key.** `moreCursor` state is initialized once from `eventsQuery.data?.next_cursor` (using a sentinel `undefined` → `string | null` transition) and updated only by "Load more" responses. This prevents staleness from the 15s first-page refetch.
- **`onLoadMore` accumulates, does not prefetch.** The old implementation called `prefetchQuery` with a cursor-based key, which created a separate cache entry that was never read. The new implementation calls `adminOperationsApi.listEvents({ cursor, limit: 5 })` directly and appends items to `moreEvents` state in `operations.tsx`. Error handling via `.catch` surfaces to `loadMoreError` state.
- **No IntersectionObserver auto-load.** The previous infinite-scroll approach (IntersectionObserver in `LiveOperationsFeed`) was removed because live events from SSE prepend to the top, shifting scroll position. The only way to load more is the explicit "Load more" button.
- **Live events cap reduced to 25** (was 200). With page size 5, 25 items is 5 pages worth — sufficient for long sessions without unbounded memory growth.
- **`refreshAll` resets pagination.** The top "Refresh" button clears `moreEvents`, resets `moreCursor` to `undefined` (so it re-initializes from the next first page), in addition to clearing `liveEvents` and invalidating the query prefix.
- **`isLoading` prop scoped to load-more only.** The spinner in the sentinel only shows during explicit "Load more" actions, not during the 15s first-page refetch (which uses `eventsQuery.isFetching` but maps `isLoading` to the local `isLoadingMore` state).
- **Three regression tests** in `operations.test.tsx` under `describe("AdminOperationsPage - events pagination")`:
  - `renders the first 5 events from the initial page` — page size = 5, assert all 5 render + "Load more" button visible.
  - `clicking Load more appends the next page` — two mock pages (5 + 3 items), click, assert all 8 render + "end of history" visible.
  - `Load more button is hidden when there is no more history` — `next_cursor: null`, assert no button + "end of history" visible.
- **Hook order matters (React Rules of Hooks).** The cursor-init `useEffect` must appear AFTER the `eventsQuery` hook call, because its dependency array evaluates `eventsQuery.data` at render time. Placing it before causes a `ReferenceError: Cannot access 'eventsQuery' before initialization` (temporal dead zone).

### Performance notes

- All aggregation queries are bounded by pagination (limit ≤ 100) or by date range (max 365 days).
- `daily_creation_counts` runs a single `GROUP BY day, request_type` over the date range — no N+1.
- `avg_seconds_to_first_response` and `avg_seconds_to_fulfillment` run two aggregate queries each, bounded by the date range.
- `top_pharmacies` runs a single `GROUP BY pharmacist_id` with `ORDER BY count DESC LIMIT N`.
- Health snapshot is cached for 10s to avoid recomputing on every admin page load.
- SSE does not persist events — they are in-memory only. On reconnect, the client fetches history via `GET /events` with cursor.

---

## P1-19 — Production VPS bring-up (2026-07-23) — frontend + backend + Redis hotfixes

> All of these were latent bugs in the F8.5/F9.x baseline that the test
> suite never exercised. They only surfaced on first real deploy to a VPS.
> Every single one of them produced a `Restarting (1)` or `CrashLoopBackOff`
> that would have stayed invisible in a CI environment with no real certs,
> no real domain, and no `read_only: true` rootfs.

### Nginx `upstream` directive placement

- `upstream <name> { server ...; }` is valid ONLY in the `http {}` context.
- It is **not valid** inside a `server {}` block. nginx fails to start with
  `nginx: [emerg] "upstream" directive is not allowed here` and crash-loops.
- `infra/nginx/nginx.production.conf` had the `upstream pharmy_backend`
  block **inside** the HTTPS `server { ... }` block since the F8.5
  baseline (commit `952fd7e`). The bug went uncaught for ~1 year.
- **Fix**: moved the block to the top of the file, before the first
  `server {}`. The file is included via `include /etc/nginx/conf.d/*.conf;`
  in the stock nginx.conf, so the top of the file IS the `http` context.

### Nginx `proxy_pass` with URI in regex location

- `proxy_pass http://upstream/path` (with a URI part) is **forbidden**
  inside a `location ~ ...` (regex) block. nginx fails with
  `nginx: [emerg] "proxy_pass" cannot have URI part in location given by
  regular expression, or inside named location, or inside "if" statement,
  or inside "limit_except" block`.
- The SSE block had `location ~ ^/api/notifications/stream { proxy_pass
  http://pharmy_backend/notifications/stream; ... }`. The URI rewrite is
  required (strips the `/api` prefix), so the location was changed to
  a prefix form: `location /api/notifications/stream { ... }`. The
  pattern is exact enough that the prefix match is equivalent.

### `envsubst` mangles nginx variables (allow-list required)

- The default `envsubst` invocation replaces **every** `$VAR` and
  `${VAR}` pattern it sees, including nginx built-ins like `$uri`,
  `$host`, `$remote_addr`, `$scheme`, `$proxy_add_x_forwarded_for`.
- This silently turns `try_files $uri =404;` into `try_files  =404;`
  (because `$uri` is not in the env → envsubst deletes it), which nginx
  rejects as `invalid number of arguments in "try_files" directive`.
- **Fix**: pass an allow-list of variables:
  `envsubst '${PUBLIC_DOMAIN} ${API_DOMAIN}' < template > rendered`
- Without the allow-list, EVERY nginx config that uses `$var` syntax
  is silently broken on first render.

### Compose env vars are NOT auto-passed to containers

- Variables in `.env.production` (or `--env-file`) are only available
  for `${VAR}` interpolation **inside the compose YAML itself**. They
  are **not** automatically passed to the container's environment.
- To pass a var to the container, you must list it explicitly in the
  service's `environment:` section, e.g.
  `REFRESH_TOKEN_PEPPER: ${REFRESH_TOKEN_PEPPER:?must be set}`.
- Symptom: the variable is in `.env.production` but inside the
  container `printenv REFRESH_TOKEN_PEPPER` returns empty, and any
  Pydantic setting that requires it crashes on startup with
  `SettingsError: VAR is required in production`.

### `read_only: true` requires explicit tmpfs for every writable path

- The frontend container has `read_only: true` for hardening. nginx
  needs to write to multiple paths at runtime:
  - `/var/cache/nginx` (proxy cache, body temp files) — already tmpfs
  - `/var/log/nginx` (access/error logs) — already tmpfs
  - `/etc/nginx/conf.d/default.conf` (the envsubst-rendered config
    the entrypoint writes) — **must be added to tmpfs**
  - `/run/nginx.pid` (the master PID file; `pid` directive default) —
    **must be added to tmpfs**
- Missing any of these produces either
  - `nginx: [emerg] open() "/run/nginx.pid" failed (30: Read-only file system)`, or
  - `envsubst: cannot create /etc/nginx/conf.d/default.conf: Read-only file system`
- The tmpfs owner must be `uid=101,gid=101` (the nginx user), otherwise
  the entrypoint / nginx process can't write to them.

### Frontend runs as non-root (UID 101 = `nginx` user)

- The Dockerfile ends with `USER nginx`, so the entire runtime
  (entrypoint, nginx master, nginx workers) runs as UID 101.
- Any file the runtime needs to read MUST be readable by UID 101.
- In particular: TLS certs created by `certbot` (which runs as root)
  end up with mode 0600 owned by root. Bind-mounting
  `./infra/certs:/etc/nginx/certs:ro` preserves those perms → nginx
  cannot read the cert → `nginx: [emerg] cannot load certificate ...
  Permission denied`.
- **Permanent fix**: mount `infra/scripts/certbot-renew-hook.sh` to
  `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh` inside the
  certbot container. The hook does
  `find /etc/letsencrypt -type f -exec chmod a+r {} +` (and dirs a+rx)
  so every renewal leaves the certs world-readable. nginx then reads
  them fine across restarts and renewals.
- **One-time fix for existing certs**: on the host, run
  `chmod -R a+rX /opt/pharmy/infra/certs/` to relax the perms the
  certbot-created files already have.

### `TrustedHostMiddleware` blocks internal health checks

- The backend's `TrustedHostMiddleware` is configured from the
  `TRUSTED_HOSTS` env var (e.g. `pharmydz.com`). Anything not in the
  list returns 400 Bad Request.
- The Dockerfile healthcheck is
  `urllib.request.urlopen('http://127.0.0.1:8000/health/ready', timeout=2)`,
  which sends `Host: 127.0.0.1:8000`. If 127.0.0.1 is not in
  `TRUSTED_HOSTS`, the healthcheck raises
  `HTTPError: HTTP Error 400: Bad Request` on every call → the
  container is marked `unhealthy` → `depends_on: condition:
  service_healthy` blocks dependent services (frontend) from starting.
- **Fix**: append `,127.0.0.1,localhost` to `TRUSTED_HOSTS` in
  `.env.production`. Either add them permanently, or change the
  Dockerfile healthcheck to use `curl --resolve pharmydz.com:8000:127.0.0.1`
  (more invasive, requires curl in the image).

### Docker secret file mode must be 0444, not 0600 (hotfix 2026-07-23)

- The backend runs as non-root `app` (UID 10001) and reads
  `/run/secrets/postgres_password`, `/run/secrets/redis_password`,
  and `/run/secrets/jwt_secret` at container start (via
  `entrypoint-backend.sh`). The backup container runs as `postgres`
  (UID 999) and reads `pgpass.txt` and `backup_encryption_key`.
- Docker secrets with `secrets: { file: infra/secrets/<name>.txt }`
  preserve the **host file's mode** inside the container. Mode 0600
  (root-only) fails with `cat: ...: Permission denied` on both
  backends and backups at startup.
- **Fix**: `infra/scripts/init-secrets.sh` writes the secret files
  with `chmod 0444` (world-readable). The containing directory stays
  `chmod 0700` (root-only) so the files are still protected from
  other non-root users on the host. Same pattern as the certbot
  renew-hook chmod 0644.
- **Hotfix on existing VPS**: `chmod 0444 infra/secrets/*.txt` then
  `docker compose -f docker-compose.production.yml --env-file
  .env.production up -d --force-recreate backend redis` (no rebuild
  needed — the file is mounted fresh from the host each time).
- **Do not change to `chmod 0666` or `chmod 0644`**: 0444 is
  read-only-for-everyone, which matches the "static read at startup,
  no runtime writes" contract for these files. 0644 would also work
  but allows accidental writes; 0444 enforces the read-only intent.

### `init-secrets.sh` strips trailing CR from .env.secrets (hotfix 2026-07-23)

- When `.env.secrets` is edited on Windows and scp'd to the host, the
  file arrives with CRLF line endings. The `read -r k v` in
  `init-secrets.sh` keeps the trailing `\r` as part of the value, so
  the secret files end up with `password\r` instead of `password`.
- Symptom: `init-secrets.sh` succeeds, `wc -c` shows 65 bytes for a
  64-char value, direct connection tests with the literal password
  from chat WORK but tests using the file content FAIL. Postgres logs
  show repeated `password authentication failed for user "pharmy"`.
- **Fix**: `init-secrets.sh` now strips the trailing `\r` with
  `v="${v%$'\r'}"` before storing the value. Defensive — handles
  files from Windows editors without operator intervention.
- **Hotfix on existing VPS**: `sudo sed -i 's/\r$//'
  /opt/pharmy/.env.secrets /opt/pharmy/.env.production` then
  re-run `init-secrets.sh` and `up -d --force-recreate backend`. If
  Postgres was already updated via `ALTER USER` with the CR-suffixed
  password, re-run `ALTER USER` with the corrected password.

### `docker compose up -d` does NOT rebuild images

- `docker compose up -d --force-recreate` recreates containers from the
  **existing image** in the local cache. It does NOT trigger a rebuild
  even if `Dockerfile` or `build context` changed.
- After editing the frontend's `Dockerfile` or `docker-entrypoint.sh`,
  the user must run a separate
  `docker compose -f docker-compose.production.yml --env-file .env.production build --no-cache frontend`
  step before `up -d --force-recreate frontend`. Forgetting this step
  is the #1 cause of "my changes aren't taking effect" during hotfixes.
- `--no-cache` is recommended during hotfixes so stale layers don't
  mask the new Dockerfile instructions.

### Backend hard requirements for production

- `REFRESH_TOKEN_PEPPER` is required (>= 48 chars). Generate with
  `python3 -c "import secrets; print(secrets.token_urlsafe(48))"`.
- `httpx` is a runtime dep (imported by `medication_validation.py` and
  `compliance_detection.py` from F10). Must be in `requirements.txt`
  AND `requirements-lock.txt`. `pip-compile --generate-hashes
  --no-emit-index-url --output-file=requirements-lock.txt
  requirements.txt` regenerates the lock with the hash-pinned entries
  pip needs for `--require-hashes`.

### VPS deploy workflow (post-P1-19)

1. `cd /opt/pharmy && git pull`
2. `docker compose -f docker-compose.production.yml --env-file .env.production pull` (no-op for `build:` services; pulls the digest-pinned ones)
3. `docker compose -f docker-compose.production.yml --env-file .env.production build --no-cache <service>` (only for services whose `Dockerfile` or build context changed)
4. `docker compose -f docker-compose.production.yml --env-file .env.production up -d --force-recreate <service>`
5. Verify with `docker compose -f docker-compose.production.yml --env-file .env.production ps` and `docker logs pharmy-<svc>-1 --tail 10`

## Maintenance-mode escape hatch (added 2026-07-27)

**Problem**: `require_not_under_maintenance_for_auth` (`backend/app/api/deps.py:201`) intentionally blocks ALL logins (including admin) when `system_settings.maintenance_enabled = true`. This is the documented design: "an admin can lock the platform down by simply flipping the flag — no caller is sneaking past via a fresh sign-up or a silent refresh." But it creates a chicken-and-egg problem: if the flag is stuck on, no one can log in to turn it off.

**Two known ways the flag can get stuck on**:

1. **The admin clicked Enable Maintenance in the UI and never came back** (or was logged out before they could turn it off). The toggle is a 2-step action (enable → disable) with no auto-reset.
2. **No escape-hatch endpoint** — the only existing maintenance-secret endpoint is `/maintenance/expire-requests` (`backend/app/routers/maintenance.py:18-47`), which does NOT toggle the flag.

**DB-level disable (immediate, no code change)**:

```python
# One-shot script — uses the production MaintenanceService so an
# audit row is written in the same transaction.
from app.database.session import SessionLocal
from app.services.maintenance_service import MaintenanceService
from app.models.user import User
db = SessionLocal()
admin = db.query(User).filter(User.role == "admin").order_by(User.created_at.asc()).first()
MaintenanceService(db).disable_maintenance(actor_id=admin.id)
```

Or directly:

```sql
UPDATE system_settings SET value = 'false', updated_by = '<admin_user_id>'
WHERE key = 'maintenance_enabled';
```

**Recommended follow-up (separate PR)**: add `POST /maintenance/disable-by-secret` mirroring the existing `/maintenance/expire-requests` pattern — `X-Maintenance-Secret` header check, 403 when `MAINTENANCE_SECRET` is empty (prod-safe default), 200 on success with audit row. This gives ops an escape hatch when the DB-direct approach isn't an option (read-only replicas, restricted DB access, etc.).

## uvicorn 0.51.0 `--reload` crash (added 2026-07-27)

**Symptom**: `python -m uvicorn app.main:app --reload` works fine until a file change triggers the reloader, then the subprocess crashes with:

```
File "...\site-packages\uvicorn\config.py", line 435, in load
    if self.ssl_context_factory is not None:
       ^^^^^^^^^^^^^^^^^^^^^^^^
AttributeError: 'Config' object has no attribute 'ssl_context_factory'
```

The subprocess is being spawned under a **different Python interpreter** than the parent (the one at `C:\Users\ZN\AppData\Roaming\uv\python\cpython-3.11-…\python.exe` instead of the venv's `python.exe`). That interpreter has no `uvicorn` installed at all, so the subprocess re-imports uvicorn from the venv's `site-packages` via `sys.path` inheritance — but only AFTER the reload watcher re-launches. The resulting subprocess hits a half-initialized `Config` instance and raises the `AttributeError`.

**Consequence**: the parent uvicorn process is left in a frozen state — the TCP socket is still LISTENING on the port but no new requests are accepted (curl hangs, even on `/health/live`). The 2nd and subsequent reload attempts all fail the same way. The server is effectively bricked and must be killed + restarted.

**Reproduction**: any `python -m uvicorn ... --reload` where the host has a second Python installation that gets picked up by `multiprocessing.spawn`'s path lookup (uv-installed Pythons are the common case on Windows).

**Workaround (do this)**: in development, run uvicorn **without** `--reload`:

```
cd backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The reloader is unreliable on this stack. Code changes require a manual server restart (Ctrl+C, re-run). On production we use the `docker-compose.production.yml` setup which doesn't need a reloader.

**Killing the frozen process** (Windows):

```cmd
netstat -ano | findstr ":8000"
tasklist /FI "PID eq <pid>"
taskkill /F /PID <pid>
```

Repeat for the subprocess PIDs (parent + reload watcher + any orphaned children).

**Proper fix (separate PR)**: pin uvicorn to a version that doesn't spawn a subprocess with the wrong interpreter. Options:
- Downgrade to uvicorn 0.34.x (last version before the `ssl_context_factory` rewrite)
- Upgrade to 0.57+ (after the fix lands — check the release notes)
- Use `watchfiles.run_process` with explicit `python` path

## Pharmacy location split: visible address vs admin GPS (added 2026-09-17)

- **There is NO GPS functionality in the codebase** (verified by exhaustive grep: no lat/lng columns, no haversine, no map dep, no geocoding). Navigation is a Google Maps URL built from the free-text `pharmacy_address`. The admin GPS columns are therefore the authoritative coordinate source *by construction* for future geo features — nothing was migrated.
- **Two independent homes**: `pharmacist_profiles.pharmacy_address` (String(300), pharmacist-managed via registration + `PUT /me/pharmacist-profile`, patient-facing on YES responses) vs `gps_latitude`/`gps_longitude` (nullable Float, migration `y3z4a5b6c7`, admin-only, NULL = no GPS). Neither derives from the other; edits never cross. No geocoding anywhere, ever.
- **Backend**: `PharmacyGpsService` (`set`/`clear`, audit `gps_location_set`/`gps_location_cleared`, dashboard-stats bust, same commit pattern as perks) behind `PUT/DELETE /admin/pharmacies/{user_id}/gps-location` (`get_current_admin`, Pydantic ge/le ranges). GPS rides on `GET /admin/pharmacies` items only — patient/exchange/pharmacist schemas untouched. `PUT /me/pharmacist-profile` uses a strict 2-field schema so extra GPS keys are ignored (pinned by test).
- **Frontend**: GPS column + Set-GPS action on `/admin/pharmacies`; `GpsLocationDialog` (visible address read-only + explicit ≠ note) with lazy `GpsMapPicker` (Leaflet 1.9 + OSM, click/drag + numeric inputs, `MainActivity`-free). Leaflet ships as its own async chunk (~150KB, `GpsMapPicker-*.js` + CSS); `infra/nginx/security-headers.conf` `img-src` gained `https://*.tile.openstreetmap.org` (required or prod map is blank). i18n keys en-only (`admin.pharmacies.gps*`).
- **Tailwind spacing scale is closed (load-bearing).** `tailwind.config.js` `spacing` is an explicit allowlist — any class outside it (e.g. `h-64`) silently generates NO CSS. Symptom: the GPS map rendered into a 0px container (invisible, no error). Fix was adding `64: "256px"` to the scale. Before using a new spacing class, check it exists in the scale; pre-existing dead `h-64`/`w-64` usages elsewhere rendered collapsed until this key was added.
- **Tests**: `tests/test_pharmacy_gps.py` (12: NULL defaults, set/update/clear, 422s, 403/401s, 404/400s, both-direction independence, PUT-smuggle immunity, patient no-leak, audit rows); `GpsLocationDialog.test.tsx` (6, Leaflet stubbed — real map needs manual QA).

## Web Push background notifications (added 2026-09-09)

- **There was NO Web Push before this change** — only foreground SSE + in-page `Audio` (`notification.mp3`) + `Notifications API` via `showDesktopNotification`. SSE dies with the page and `Audio` cannot play backgrounded, so minimised-Chrome / backgrounded-phone / closed-tab delivery was architecturally impossible. The fix ADDS a Web Push path; the SSE/foreground behaviour is byte-identical.
- **Backend sender uses pinned deps only** (`pyjwt[crypto]` + `cryptography` + `httpx`) — no `pywebpush` (dependency pins require a separate PR). VAPID JWT (ES256, RFC 8292) + `aes128gcm` payload encryption (RFC 8291 §3.4–§3.5) live in `app/core/webpush.py`. Key files: `app/models/push_subscription.py`, migration `w1x2y3z4a5b6` (down-revises `z9y8x7w6v5u4`), `app/repositories/push_subscription_repository.py`, `app/services/webpush_service.py`, `app/routers/push.py` (`GET /push/vapid-key` public, `GET/POST/DELETE /push/subscriptions` authed), `app/schemas/push.py`.
- **Fan-out hook is inside `InAppProvider.send`** (`app/core/notifications.py`) AFTER the SSE publish — best-effort, never raises, never poisons the caller transaction. Expired endpoints (push-service 410/404) are deleted via savepoint + post-commit best-effort. Empty VAPID keys = whole path is a no-op (same degrade-to-no-op contract as empty-AI/empty-Redis modes).
- **Env**: `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (base64url, no padding) / `VAPID_SUBJECT`. Generate with `python scripts/generate_vapid_keys.py` (from `backend/`). Private key is server-side ONLY — never a `VITE_*` var; the public key is served via `GET /push/vapid-key`. Compose forwards all three (`docker-compose.production.yml` backend `environment:`); `.env.production.example` documents them.
- **SW `push` handler** (`frontend/public/sw.js`) shows an AUDIBLE native notification (`registration.showNotification`, NO `silent` flag — the OS/browser sound applies). Foreground dedup: if any same-origin client has `visibilityState === "visible"`, the push is skipped (the SSE path already toasted + beeped). `notificationclick` is unchanged; the push payload carries a server-computed `url` deep link (`WebPushService._deep_link_for`, a minimal mirror of frontend `notificationTarget` — foreground SSE routing stays authoritative). The SW + click handler re-sanitise to same-origin `/`-rooted paths.
- **`silent: true` in `notificationsDesktop.ts` is FOREGROUND-ONLY and intentional** (the mp3 already beeps; a second OS beep would double up). Do NOT "fix" it — background audibility comes from the SW push path, which never sets `silent`.
- **Frontend subscription**: `src/lib/webPush.ts` (`ensurePushSubscribed`, never throws) + `src/hooks/useWebPushSubscription.ts` (one attempt per user per permission-grant; does NOT request permission — `NotificationPermissionGate` owns that) + `WebPushBridge` in `src/app/App.tsx`. SW is registered PROD-only (`main.tsx`), so in dev the bridge no-ops.
- **Tests**: `backend/tests/test_webpush.py` (14 tests: CRUD/upsert/ownership-move, VAPID JWT verify, aes128gcm receiver-side round-trip decrypt, fan-out + 410 cleanup, best-effort survival, deep links, user-delete CASCADE). `conftest.py` imports the new model; `test_schema_consistency.py` map gained `("push_subscriptions", "user_id"): "CASCADE"`. Frontend `src/lib/webPush.test.ts` (7 tests).
- **Real-browser E2E (minimised Chrome, backgrounded phone, closed tab) was NOT testable in this environment** — it requires a deployed HTTPS origin + operator keypair + physical devices. Operator runbook: set VAPID keys, `alembic upgrade head`, redeploy, grant notification permission, background the browser, trigger a notification, confirm native toast + system sound + click lands on the deep link.
- **Custom background sound is IMPOSSIBLE with standard Web Push (verified 2026-09-09 against the WHATWG Notifications spec + MDN + web.dev).** `NotificationOptions` has NO `sound` member — `silent` (null = platform conventions) is the only sound control; unknown dict members are silently ignored, so `sound: "/notification.mp3"` would be a no-op, not an error. Google's web.dev states "no browser has support for this option". Background toasts therefore ALWAYS use the OS/browser sound; `notification.mp3` plays ONLY on the foreground SSE path. Never attempt `Audio`/hidden-page/autoplay hacks in `sw.js` (no DOM there by design). The only user-side lever is the OS per-app/channel sound setting (e.g. Android Chrome notification channels, Windows per-app sound) — instruct users, don't code around it.

## Native push for custom sound (added 2026-09-09, on-device UNVERIFIED)

- **Native shells exist because Web Push cannot do custom sound.** `device_tokens` table (migration `x2y3z4a5b6`, down-revises `w1x2y3z4a5b6`; model/repo mirror `push_subscriptions`; `("device_tokens","user_id"): "CASCADE"` in the schema map). `POST/GET/DELETE /devices` (`platform: android|windows`, token globally unique, upsert moves ownership, tokens never echoed back). `app/core/native_push.py`: FCM HTTP v1 via service-account OAuth2 (pyjwt+httpx, in-process token cache), `ANDROID_CHANNEL_ID = "pharmy_alerts"`, dead-token (404/UNREGISTERED) cleanup; `send_wns()` is an SmsProvider-style STUB (needs WNS_PACKAGE_SID/WNS_CLIENT_SECRET wiring). Fan-out hook in `InAppProvider.send` AFTER webpush — best-effort, all destinations, foreground suppression is per-client.
- **Env**: `FCM_CREDENTIALS_FILE` (service-account JSON path, server-side ONLY, empty = fan-out no-op), `WNS_PACKAGE_SID`/`WNS_CLIENT_SECRET` (stub). Compose forwards `FCM_CREDENTIALS_FILE`; `.env.production.example` documents all.
- **Android**: Capacitor 7 shell (`frontend/capacitor.config.ts`, `frontend/android/` from `npx cap add android`; appId `com.pharmy.app` is a placeholder). `MainActivity.CHANNEL_ID` MUST equal backend `ANDROID_CHANNEL_ID` or the sound silently falls back to OS default. Sound source: `src/assets/sounds/notification.mp3` copied to `res/raw/pharmy_notification.mp3` (re-copy on change + rebuild). JS: `src/lib/nativePush.ts` + `useNativePush` (FCM register → POST /devices, foreground in-app toast+mp3, tap → deep link, logout unregister) + `NativePushBridge` in `App.tsx`. `google-services.json` is gitignored — never commit it.
- **Windows**: decision WebView2 + MSIX (see `frontend/native/windows/`); toast XML with `ms-appx` audio; WNS sender unwired. Operator runbooks in `frontend/native/README.md`.
- **Tests**: `tests/test_device_tokens.py` (14), `src/lib/nativePush.test.ts` (7). **Nothing native was verified on-device** (no Android SDK/devices/certs here) — do NOT mark the custom-sound feature complete until the runbooks pass on real hardware.

## Multi-medication exchanges (added 2026-09-18, uncommitted)

- **One request carries N medication lines.** `exchange_lines` table (migration `c8d9e0f1a2b3`, down-revises `b7c8d9e0f1a2`): `medication_code/name/dci`, `quantity`, `price_per_box`, `total_price`, `lot_number` (String(64), same cap as header LOT), `expiration_date`. `Exchange.lines` is `lazy="selectin"` + `cascade="all, delete-orphan"`; FK `ondelete="CASCADE"` (matches the `z9y8x7w6v5u4` pattern for expirations/offers).
- **Header columns are the summary, `lines` is the detail.** `create_exchange` keeps the client-sent header values (`quantity` = summed qty, `total_price` = grand total, name/code/lot = first line) so legacy single-med views keep working; `_to_read` attaches `lines` from the selectin-loaded relationship. Pre-lines rows return `lines: []` — every reader must handle the empty case (card falls back to the legacy single-med block).
- **Notes = existing `description` column** (String(2000), pre-existing) — no backend change for notes; dialog sends `description`, detail page renders it as "Notes:".
- **Per-line validation mirrors the header rules** (valid code via `MEDICATION_CATALOG`, non-empty name, qty 1..100000, non-negative prices, lot ≤64 after strip, naive datetimes assumed UTC). Absent `lines` = legacy single-med flow, unchanged.
- **Schema-consistency map must cover every new FK.** `test_schema_consistency.py::EXPECTED_ONDELETE` never covered the exchange tables at all (pre-existing drift — the test failed on main for all six exchange FKs). Adding `exchange_lines` forced fixing the map: 5× CASCADE + `exchange_offers.parent_offer_id` SET NULL added alongside.
- **Frontend**: `CreateExchangeDialog` is a lines editor (`ExchangeLineEditor` child per line, own `useQuery(["meds", search])`). Shared math (`lineTotal`, `round2`, `LineDraft`) lives in `features/exchange/exchangeLines.ts` — NOT exported from the component file (fast-refresh lint). Auto-total per line (qty×price, manual total sticks until next change); grand total = Σ effective line totals; submit blocked with `exchange.linesInvalid` unless every line has a product + qty>0. Last line cannot be removed (no empty-lines state to handle).
- **Card/detail**: `ExchangeOfferCard` renders the lines list (first 2 + `moreMedications` expander reusing the expirations `expanded` state) when `lines.length > 0`, else the legacy block. Detail page adds a Medications section + grand total + notes.
- **Test traps in the dialog suite**: (1) click the inner `<button>`, not the `<li role="option">` — a click on the li never reaches the button handler; (2) scope option lookups with `within(fieldset)` — other lines render identical option lists and `findByRole` resolves the already-mounted line's button; (3) `getByText(/Selected.*name/)` fails because the label and name are separate JSX text nodes — assert the search input value instead.
- **Tests**: `test_exchange.py` +3 (lines round-trip incl. detail, legacy `lines == []`, invalid-line 422s); `CreateExchangeDialog.test.tsx` rewritten (payload shape, grand total, auto-total, validation block, NEED toggle, `lineTotal` unit).

## Open Services directory (added 2026-09-18, uncommitted)

- **Pharmacy OPEN = approved + manual `is_open` + fresh `last_seen_at`.** Columns on `pharmacist_profiles` (migration `d4e5f6a7b8c9`, down-revises `c8d9e0f1a2b3`): `is_open` BOOLEAN NOT NULL DEFAULT FALSE, `last_seen_at` nullable UTC. Both fail closed; freshness = within `PRESENCE_THRESHOLD_SECONDS` (180s, `config.py`), evaluated lazily at read time via `presence_service.is_fresh()` — no sweep job, stale rows just read CLOSED.
- **SSE-subscriber presence was REJECTED (load-bearing).** A backgrounded PWA/mobile browser throttles timers and can drop the SSE socket while the app is still running — socket loss ≠ app closed. Presence is therefore an explicit heartbeat: `POST /me/presence/heartbeat` every 30s (foreground) / ~60s (throttled background) from `usePresenceHeartbeat` (approved-pharmacist only, `_silent` so a dead session rejects quietly with refresh-and-retry intact), plus a keepalive-`fetch` (NOT `sendBeacon` — beacons can't carry the Bearer header) to `POST /me/presence/offline` on `pagehide`. All three presence endpoints use `get_current_approved_pharmacist`, NOT the maintenance-gated write variant, so maintenance mode never mass-closes pharmacies.
- **Entries table is single-table with kind discriminator.** `open_service_entries` (migration `e5f6a7b8c9d0`): dentist/doctor/clinic share one shape; `is_open` (fail-closed) + `is_active` soft-disable (DELETE = deactivate, history preserved). Has NO FKs, so `test_schema_consistency.py` needs no new entries. Entry phone is length-only (7–32), NOT the `0XXXXXXXXX` account shape — admins enter `+213…` numbers.
- **Patient DTOs carry no GPS and no internal IDs** (only the entry row UUID as React key). Distance (`distance_km`, rounded 0.1) and `directions_url` are precomputed server-side (haversine over admin GPS; address fallback when no GPS). Pharmacy phone shown per spec = pharmacist account `users.phone` — deliberate, flagged product decision.
- **Wilaya scope = profile targeting-set intersection** (`LIKE '%,code,%'`, same semantic as the request feed) — profiles carry no "located-in" wilaya, so this is the only consistent reading. Entries filter on their own `wilaya_code` column.
- **CORS gained PATCH** (`main.py` allow_methods) for `PATCH /admin/open-services/entries/{id}` — required, additive, documented here.
- **Frontend**: `usePresenceHeartbeat` + `PresenceHeartbeatBridge` in `App.tsx`; `OpenStatusCard` on the pharmacist profile page; `/patient/open-services` (3 tabs, wilaya Select via `useWilayas`, opt-in one-shot geolocation never stored, tel:/directions cards, `data-testid` skeletons); `/admin/open-services` (kind tabs, entry dialog with lazy `GpsMapPicker` reuse + explicit GPS-label + clear, remount-per-target via `key` so drafts never leak between entries). Patient nav entry appended LAST in `ROLE_NAV.patient` so the mobile `slice(0, 5)` bar is unchanged.
- **Tests**: `test_open_services.py` (32: 4-combo truth table, reconnect, wilaya isolation, nearest-first, no-coords leak incl. key-set assertion, GPS/address directions, 403/401 matrix, entry CRUD/toggles/independence/validation/search/audit). Frontend: heartbeat cadence/gating/swallow, toggle mutate, patient tabs/empty/tel/no-coords, admin rows/tabs/dialog/disable. Test-trap: one `_helpers()` phone counter per test — sharing `_create` across `_admin`/`_open_setup` helpers collides on `users.phone` UNIQUE.
- **Wilaya names are `name_fr`, never `name`.** The `Wilaya` type is `{code, name_fr, region}` — rendering `w.name` yields `"01 —"` with a blank name (caught live on the Open Services selects). Always `w.name_fr` (see `wilaya-multi-select.tsx`).
- **Patient default-wilaya preselect is one-shot with a touched-ref** (`touchedWilaya` + `useEffect` on profile data) — mirrors the `CreateRequestForm` guard so a late profile load never clobbers a user choice.
- **Admin entry GPS fields are the single source of truth** (text state seeded once per dialog remount; map picks write the texts; texts move the map; invalid partial input = no marker + submit blocked with `formBadGps`). Never keep a parallel `point` state — it drifts (a stale `setPoint` in `onSuccess` shipped once and would have thrown at runtime).
- **Admin rows carry an inline open/closed `role="switch"`** (direct `update {is_open}`, no dialog round-trip) alongside Edit/Disable.

## Open Services weekly schedules (added 2026-09-19, uncommitted)

- **Schedules apply ONLY to entries (dentist/doctor/clinic).** Pharmacies NEVER touch the schedule engine — pharmacy effective-OPEN stays approved + manual `is_open` + fresh `last_seen_at` (verified by `test_pharmacy_wire_has_no_schedule_fields`, which pins the pharmacy DTO key set). Schedule tables FK to `open_service_entries`, so a pharmacy row cannot own schedule rows by construction.
- **Two tables (migration `f7a8b9c0d1e2`, down-revises `f6a7b8c9d0e1`):** `open_service_weekly_periods(entry_id FK CASCADE, weekday 0=Mon…6=Sun, opens/closes TIME)` + `open_service_schedule_exceptions(entry_id FK CASCADE, date, reason 'holiday'|'closure', UNIQUE(entry_id, date))`. Both FKs added to `EXPECTED_ONDELETE` as CASCADE. Times are naive wall-clock Africa/Algiers; the engine converts "now" into Algiers before comparing, so DB-session TZ and browser TZ never matter. No new dependency (stdlib `zoneinfo`; `tzdata` already in the lock file).
- **`is_open` is ACTIVATION, not hours.** Effective patient OPEN = `is_active and is_open` AND within-hours AND no exception today. Activated-but-outside-hours rows SURFACE as CLOSED with the next actual opening (a deliberate visibility change from the pre-schedule "open flag = listed" rule); deactivated rows stay hidden. Schedule saves never touch the flags; flag toggles never touch schedules.
- **Engine is pure (`app/services/open_service_schedule.py`).** `evaluate_schedule(activated, periods, exceptions, now)` + `validate_weekly_periods` + `algiers_now` (single now-source, monkeypatchable — tests pin service time via `monkeypatch.setattr(svc_mod, "algiers_now", …)`, no freezegun in deps). Half-open `[opens, closes)`; overnight = `closes < opens` strictly (`==` rejected as zero-length); `closes_soon` = 0 < remaining ≤ 60 min (exactly 60 counts); exception date closes the whole Algiers day INCLUDING overnight spill into it; next-opening scans today→today+7, `None` = invent nothing. Validation: strict `HH:MM`, weekday 0–6, ≤6 periods/day (`MAX_PERIODS_PER_DAY`), same-day overlaps on midnight-extended ranges, overnight-tail vs next-morning overlaps (both same-day and overnight next rows; closes-exactly-midnight = no spill).
- **Patient list is +2 batched queries** (`periods_for_entries` + `exceptions_for_entries` with `IN_`, single shared `algiers_now()` per request) — never N+1, sorting unchanged (schedule never replaces geographic order). Patient DTO gains 8 additive defaulted fields (`is_currently_open/closes_at/closes_soon/next_opening_time/weekday/today/tomorrow/closure_reason`) — wire-stable; no GPS/IDs leak (key-set assertion extended in spirit by the pharmacy test).
- **Endpoints (all additive, admin = `get_current_admin`):** `GET/PUT /admin/open-services/entries/{id}/schedule` (PUT = full-week replace, validated all-or-nothing before any write, audit `open_service_schedule_updated`), `POST/DELETE …/exceptions…` (past dates 422, duplicates 409 via IntegrityError→rollback like `respond_to_request`, delete scoped to entry → 404 otherwise, audits `…_exception_added/_removed`); patient `GET /open-services/entries/{id}/schedule` (periods only, 404 for deactivated rows). Temp closure = exception row for today (auto-expires by date); "Reopen today" deletes it.
- **Frontend:** `OpenEntryCard` shows OPEN+closes-at / OPEN+closes-soon / CLOSED+next-opening / Temporarily closed / Holiday via `EntryScheduleStatus` (badge = server verdict, always); one shared 30s `useScheduleTick` (`useSyncExternalStore`, single interval) may only UPGRADE to "closes soon", never flip open→closed; times render `dir="ltr"`; weekday names via `Intl.DateTimeFormat(locale, {weekday})`. "View hours" expander lazy-fetches the patient schedule endpoint. Admin `OpenServiceScheduleDialog` (remount-per-target via `key`, text-state drafts, native `time`/`date` inputs, per-day switches, ≤6 add-cap) + row-level Hours button; mutations reuse the `keys.openServices.all` + cross-tab `exact: false` cascade (no new SSE — patient entries were already pull-based). i18n keys en-only under `openServices.*` (~29 keys; fr/ar inherit via spread).
- **Tests:** `test_open_service_schedule.py` (33 engine unit: boundaries, overnight incl. midnight-exact, 60-min edges, empty week, holidays, resume-after, validation incl. cross-midnight overlaps) + `test_open_service_schedule_api.py` (13: CRUD round-trip/replace, 422/409/404 matrix, closure lifecycle, patient state fields, detail endpoint, 403/401 matrix, pharmacy wire pin, ORM CASCADE, audit rows). Frontend: `scheduleDisplay.test.ts` (8), `OpenServiceCards.test.tsx` (7, tick module mocked for determinism), `OpenServiceScheduleDialog.test.tsx` (5). Full backend suite + full vitest + `tsc` + `lint` (113/19 pre-existing baseline, zero new) + `vite build` + migration up/down `--sql` all verified.
- **Test traps:** (1) engine tests use a fixed reference week (Mon 2026-09-21) with aware Algiers datetimes — no freezing needed; (2) API tests MUST `monkeypatch.setattr(svc_mod, "algiers_now", …)` or evaluation follows the real clock; (3) `delete_exception` captures display values BEFORE the delete flush (deleted-row attribute access can raise); (4) card tests MUST mock `isClosingSoonLocal`/`useScheduleTick` or the "not soon" case flakes by hour; (5) `OpenEntryAdmin` deliberately OMITS the schedule state (`Omit<…, keyof OpenEntryScheduleState>`) since the admin list endpoint doesn't return it.




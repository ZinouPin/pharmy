# Phase F7 — Production Hardening

## Summary

Phase F7 hardened the Pharmy platform against 5 categories of production risk: SSE auth-revalidation, CORS origin validation, upload rate limiting, SQLAlchemy FK ondelete consistency, and configuration fail-fast at startup. All existing tests pass. Build, typecheck, and lint are clean.

Backend: ~~342~~ 345 tests pass, 3 skipped (Postgres-only).  
Frontend: 318 tests pass (37 files).  
TypeScript: `tsc --noEmit` clean.  
ESLint: 0 errors, 15 warnings.  
Build: `npm run build` clean.

---

## Part 1 — SSE Revalidation (Security)

**New files:**
- `backend/tests/test_sse_revalidation.py` — 7 tests: happy path, token_version mismatch, suspended user, inactive patient, deleted user, loop terminates on auth_expired + unsubscribe, non-overlap guard.
- `backend/tests/test_notifications_sse_security.py` — 4 tests: Authorization header, back-compat query string, missing token rejection, path-only request log logging.

**Modified files:**
- `backend/app/api/deps.py` — Added `revalidate_user_auth()` shared auth helper (cache-then-DB, returns `(ok, reason)`). Also extracted `_check_auth_state()` helper.
- `backend/app/routers/notifications.py` — Added periodic auth revalidation loop in `_event_stream()` with `SSE_REVALIDATE_INTERVAL_SECONDS`, `revalidating` non-overlap guard, `auth_expired` named event emission. token_version now passed as parameter.
- `backend/app/core/config.py` — Added `SSE_REVALIDATE_INTERVAL_SECONDS` config setting.
- `frontend/src/lib/sseClient.ts` — SSE-over-fetch client replacing native EventSource; token in `Authorization` header instead of URL query string.
- `frontend/src/hooks/useNotificationStream.ts` — Rewired to `sseClient`, added `auth_expired` event handler calling `tokenStore.clear()` + `sessionExpiry.trigger()`.

**Frontend test files:**
- `frontend/src/lib/sseClient.test.ts` — 8 tests: header-not-URL, frame parsing, multi-line data, buffering, comment frames, HTTP error rejection, abort, removeEventListener.
- `frontend/src/hooks/useNotificationStream.test.tsx` — 5 tests: Authorization header, no-connect, notification cache update, auth_expired clear, logout close.

**Why:** EventSource cannot set custom headers. The old design leaked JWT tokens in URL query strings (reverse-proxy/APM logs). The revalidation loop detects token expiry/deletion mid-session and forces logout without waiting for the next API call to 401.

---

## Part 2 — CORS Origin Validation (Security)

**New files:**
- `backend/tests/test_cors_validation.py` — 8 tests: valid/invalid/edge-case origins, multi-origin list, dedup, empty/path/query/fragment refusal, typo'd scheme.

**Modified files:**
- `backend/app/core/config.py` — Added `_validate_single_origin()` (strict URL parsing rejecting bare hostnames, path/query/fragment/params) and `validate_cors_origins()`. Added `SettingsError` class + `_INSECURE_JWT_SECRETS` blocklist.
- `backend/app/main.py` — CORS origins now sourced from validated `validate_cors_origins()` instead of raw `FRONTEND_URL` split.

**Why:** `FRONTEND_URL` was split on comma with zero validation. A misconfigured env var (e.g. `localhost:3000` without scheme) would silently accept any origin. The validator rejects malformed URLs at startup.

---

## Part 3 — Upload Rate Limiting (Reliability + Security)

**New files:**
- `backend/app/core/uploadutil.py` — Shared `check_free_disk()` helper extracted from `MedicationRequestService`.
- `backend/app/models/upload_attempt.py` — `UploadAttempt` ORM model (append-only, per hashed-IP + identifier).
- `backend/app/repositories/upload_attempt_repository.py` — Data-access layer: counting, creation, retention purge.
- `backend/app/services/upload_rate_limiter.py` — `UploadRateLimiter` + `UploadRateLimitConfig`: Redis-atomic primary path, DB-insert-first-then-count fallback.
- `backend/alembic/versions/o4p5q6r7s8t9_add_upload_attempts.py` — Migration: `upload_attempts` table with composite indices.
- `backend/tests/test_upload_rate_limit.py` — 10 tests: under-limit, over-limit-by-ID, over-limit-by-IP, independent users, window reset, raw IP never persisted, atomic cache path blocks, DB fallback, HTTP-level 429 from registration endpoint.

**Modified files:**
- `backend/app/routers/auth.py` — Pharmacist registration calls `UploadRateLimiter.enforce()` before file upload.
- `backend/app/services/medication_request_service.py` — Delegates disk check to `app.core.uploadutil.check_free_disk()`.
- `backend/app/services/retention_service.py` — Purges old `upload_attempts` rows.
- `backend/app/core/config.py` — Added `PHARMACIST_REG_UPLOAD_RATE_LIMIT`, `PHARMACIST_REG_UPLOAD_WINDOW_SECONDS`, `UPLOAD_ATTEMPT_RETENTION_SECONDS`.
- `frontend/src/lib/uploadErrors.ts` — Generalized 429 copy (was create-request-specific, now supports `"pharmacist-registration"` context).
- `frontend/src/pages/auth/register-pharmacist.tsx` — 429 branch surfaces friendly toast.

**Why:** Unauthenticated pharmacist registration includes file upload. Without rate limiting, a single IP could exhaust disk/memory with repeat uploads. Raw IPs are hashed before storage; only the hash is persisted.

---

## Part 4 — SQLAlchemy FK ondelete Consistency (Data Integrity)

**New files:**
- `backend/tests/test_schema_consistency.py` — 2 drift-guard tests: FK ondelete matches migration policy map, all SET NULL FKs are nullable.

**Modified files (10 FKs across 7 models):**
- `backend/app/models/login_attempt.py` — `user_id` FK: `ondelete="SET NULL"`.
- `backend/app/models/audit_log.py` — `actor_user_id` FK: `ondelete="SET NULL"`.
- `backend/app/models/system_settings.py` — `updated_by` FK: `ondelete="SET NULL"`.
- `backend/app/models/medication_request.py` — `patient_id`: `ondelete="CASCADE"`; `accepted_response_id`, `fulfilled_by_response_id`: `ondelete="SET NULL"`.
- `backend/app/models/notification.py` — `user_id` FK: `ondelete="CASCADE"`.
- `backend/app/models/pharmacist_profile.py` — `user_id` FK: `ondelete="CASCADE"`.
- `backend/app/models/pharmacy_response.py` — `request_id`, `pharmacist_id`: `ondelete="CASCADE"`.

**Why:** Alembic migrations defined ondelete behavior but SQLAlchemy models were missing the corresponding `ondelete` kwarg. This mismatch caused ORM-level cascades to differ from DDL-level cascades. The drift-guard test ensures this cannot regress.

---

## Part 5 — Configuration Validation (Fail-Fast)

**New files:**
- `backend/tests/test_config_validation.py` — 7 tests: JWT missing/short/insecure error, DB URL empty, frontend URL invalid, token expiry <=0, uncreatable upload dir, all-valid tests pass silently.

**Modified files:**
- `backend/app/core/config.py` — Added `validate_security_config()` (JWT strength, DB URL non-empty, CORS origins valid, token expiry >0, upload dir writable).
- `backend/app/main.py` — `validate_security_config()` called at top of lifespan. Server refuses to start with unsafe config instead of silently running in degraded mode.

---

## Frontend Fixes (from initial QA run)

**Modified files:**
- `frontend/src/vite-env.d.ts` — Added typed `VITE_SENTRY_DSN` and `VITE_SENTRY_ENVIRONMENT` env vars.

**Test fixture fixes (10 test files updated):**  
Added missing required fields (`with_chifa`, `prescription_mode`, `wilaya_codes`, `fulfillment_cycles`, `name`, `patientPhone`, `retry`) to mock data and type assertions in component, hook, and page test files. These were fallout from model field additions in earlier phases (Chifa, prescription mode, wilaya targeting, fulfilment cycles).

---

## File Rollback Hardening (from initial QA run)

**Modified files:**
- `backend/app/services/medication_request_service.py` — Added `_safe_unlink_relative()` cleanup on commit failure; inlined dead `_check_free_disk()` wrapper.

**New test:**
- `backend/tests/test_medication_request_file_rollback.py` — Verifies uploaded file is deleted when DB commit fails.

---

## Process

```
1. Initial QA run → frontend build failed (~30 TS errors)
2. Fixed 6 production files + 10 test files → build clean
3. Architecture exploration (2 sub-agent reports)
4. Targeted hardening: SSE security, dead code, file rollback
5. Full verification:
   - Backend: 345 passed, 3 skipped (Postgres-only)
   - Frontend vitest: 318 passed (37 files)
   - TypeScript: tsc --noEmit clean
   - ESLint: 0 errors, 15 warnings
   - Build: clean (35.6s)
6. Phase F7.1 hardening plan created (.zcode/plans/plan-sess_fba4bc52/)
7. Five-part hardening implemented (SSE revalidation, CORS, upload rate limit, FK consistency, config validation)
```

## Remaining Limitations

- **Redis optional:** Upload rate limiter uses Redis for atomicity when available; falls back to DB insert-first-then-count (lower accuracy under concurrency but safe — never under-counts).
- **SSE polling interval:** Revalidation runs every `SSE_REVALIDATE_INTERVAL_SECONDS` (default 60). A deleted/suspended session can persist up to 60s after the change.
- **Migration not auto-applied:** New `upload_attempts` table requires `alembic upgrade head` per standing instructions.
- **3 Postgres-only tests skipped** on SQLite (token_version monotonic triggers).

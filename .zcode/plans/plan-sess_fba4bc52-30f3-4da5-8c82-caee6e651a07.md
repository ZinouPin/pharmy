# Phase F7.1 — Hardened Production Hardening Plan (v2)

Review requirements folded in: non-overlapping revalidation, stricter CORS origin parsing, hashed-IP-only storage with race-safe atomic counting, centralized startup config validation, and the new integration tests. No features / business-logic / API-contract changes.

---

## Part 1 — Secure SSE Revalidation (hardened)

**Auth helper deduplication** — `backend/app/api/deps.py`
- New `def revalidate_user_auth(user_id: str, token_ver: int, db: Session) -> bool`: cache-then-DB lookup; returns `False` iff user missing / `token_version` mismatch / status suspended / (patient & status != active). Matches exactly the connect-time checks (no pharmacist-approved check, per your decision). Raises nothing.
- Refactor `get_current_user` and `notifications._resolve_user_for_stream` to call it → removes the triplicated logic (satisfies "no duplicated authentication logic").

**Revalidation in the loop** — `backend/app/routers/notifications.py`
- Pass `token_ver` + a DB-session factory (`get_db`) into `_event_stream`.
- Add `SSE_REVALIDATE_INTERVAL_SECONDS` (config, default 45). Track `last_revalidated`; on each keep-alive timeout, if the interval elapsed, run a revalidation.
- **Non-overlap guard (hardening req #1):** an `asyncio.Lock`-style `revalidating` flag — if a revalidation is still in flight, SKIP this interval (never start a second). Ensures max one concurrent revalidation per connection.
- On failure: emit named event `auth_expired` via `bus.encode_sse`, log `"sse auth_expired user=%s reason=%s"`, then `return`. The existing `finally: bus.unsubscribe(sub)` runs **exactly once** (it's outside the loop; `return` is the only new exit path) → no zombie connections, no double-unsubscribe.
- DB/network errors during revalidation are best-effort (log + continue), matching the fail-open cache philosophy.

**Frontend** — `frontend/src/hooks/useNotificationStream.ts`
- `source.addEventListener("auth_expired", handler)`: `tokenStore.clear()` (stops browser auto-reconnect via existing token-subscribe effect) + `sessionExpiry.trigger(currentPath)` (reuses existing SessionExpiredDialog, preserves route). Network errors keep current browser-backoff behavior.

**Config** — `backend/app/core/config.py`: `SSE_REVALIDATE_INTERVAL_SECONDS: int = 45`.

**Tests** — `backend/tests/test_sse_revalidation.py`
- Unit: `revalidate_user_auth` happy path + each failure branch (missing user, token_version bump, suspended, inactive patient).
- Loop: terminate + `unsubscribe` after suspension, after logout-all (token_version), after user deletion.
- **Hardening integration:** logout-all → `auth_expired` → re-login → reconnect succeeds.
- **Hardening integration:** two rapid interval expirations while a revalidation is artificially slow never execute concurrently (assert single in-flight).

---

## Part 2 — CORS Validation (hardened)

**Backend** — `backend/app/core/config.py`
- New `validate_cors_origins() -> list[str]`:
  - Splits `FRONTEND_URL` on `,`; empty → `SettingsError("FRONTEND_URL is required")`.
  - Each origin parsed with `urllib.parse.urlparse`. MUST be: scheme in `{http, https}`, `netloc` non-empty (hostname present), `path` empty-or-`/`, **`query == ""`**, **`fragment == ""`**, **`params == ""`**. Rejects `htps://`, `localhost`, `abc`, `https://example.com?abc`, `https://example.com/#home`, trailing garbage.
  - Normalize: strip trailing slash; dedupe; return.
- `main.py:172`: replace inline split with `validate_cors_origins()`.

**Tests** — `backend/tests/test_cors_validation.py`: valid passes; each invalid form (missing scheme, bad scheme, bare hostname, query, fragment, empty) raises; multi-origin list all-valid passes; normalization strips trailing slash + dedupes.

---

## Part 3 — Upload Rate Limiting (hardened: hashed-IP-only, race-safe)

**Storage (hashed IP only)** — `backend/app/models/upload_attempt.py`
- `UploadAttempt(ip_hash: str|None String(64), identifier: str String(64), kind: str String(32), created_at)`. Indexes `(ip_hash, kind, created_at)` and `(identifier, kind, created_at)`. No raw IP column ever.
- New migration `o4p5...` (down-revises `n3o4p5q6r7s8`).
- Repo `backend/app/repositories/upload_attempt_repository.py`: `count_recent_by_ip(ip_hash, kind, since)`, `count_recent_by_identifier(identifier, kind, since)`, `create(...)`, `delete_older_than(cutoff)`. Mirrors `LoginAttemptRepository`.
- Reuse `netutil.hash_client_ip` verbatim for the salted hash (same strategy as LoginAttempt).

**Race-safe enforcement** — `backend/app/services/upload_rate_limiter.py`
- `UploadRateLimiter.enforce(kind, ip_hash, identifier)`:
  1. **Insert-first** the attempt row (flush) BEFORE counting — so a concurrent request's row is visible to the other's count within the same transaction snapshot is NOT guaranteed, so additionally:
  2. Count `(ip_hash, kind, since)` and `(identifier, kind, since)` after the insert.
  3. If either ≥ limit → **rollback** the insert, raise **429** with `Retry-After: <seconds remaining>` header and a friendly `detail`.
  4. Else commit the counter row.
- Because two concurrent uploads can still both pass the count (classic TOCTOU), add an **advisory per-key guard** via the existing Redis cache (atomic `INCR` with TTL when cache enabled; if Redis unavailable, fall back to the DB count which is still tighter than today). This makes the limiter race-safe when Redis is present and best-effort-better when not.
- Call `check_free_disk()` → 507 on low disk (extracted below).

**Shared disk check** — `backend/app/core/uploadutil.py::check_free_disk()` extracted from `medication_request_service._check_free_disk`; both call sites delegate (zero behavior change).

**Config** — `backend/app/core/config.py`: `PHARMACIST_REG_UPLOAD_RATE_LIMIT: int = 5`, `PHARMACIST_REG_UPLOAD_WINDOW_SECONDS: int = 3600`, `UPLOAD_ATTEMPT_RETENTION_SECONDS: int = 86400`.
**Retention** — hook `upload_attempts` purge into `RetentionService.run` + its logging.
**Wire-in** — `backend/app/routers/auth.py` `POST /auth/register/pharmacist`: add `request: Request`, compute `ip_hash`, call `UploadRateLimiter(db).enforce("pharmacist_registration", ip_hash, phone)` before `_save_document`. 429 carries Retry-After.

**Frontend** — `frontend/src/lib/uploadErrors.ts`: generalize the 429 copy to be upload-generic (not create-request-specific). `frontend/src/pages/auth/register-pharmacist.tsx`: add a 429 branch in `onSubmit` surfacing a friendly toast.

**Tests** — `backend/tests/test_upload_rate_limit.py`: under-limit passes; at-limit → 429 + Retry-After present + correct seconds; resets after window; independent IPs/identifiers don't interfere; disk-floor still 507. **Hardening integration:** two near-simultaneous uploads cannot both exceed the limit (concurrent test via threads/asyncio). Confirm no raw IP is persisted (inspect row).

---

## Part 4 — SQLAlchemy FK ondelete Consistency

Add `ondelete=` to all 10 model FKs to exactly match migrations (additive; preserves `use_alter`/`name=`):
- **CASCADE (5):** `medication_request.patient_id`, `pharmacy_response.{request_id, pharmacist_id}`, `pharmacist_profile.user_id`, `notification.user_id`.
- **SET NULL (5):** `medication_request.{accepted_response_id, fulfilled_by_response_id}`, `audit_log.actor_user_id`, `login_attempt.user_id`, `system_settings.updated_by`.

No migration (Alembic already correct); no Postgres behavior change; makes `create_all` (SQLite tests) match prod DDL.

**Test** — `backend/tests/test_schema_consistency.py`: assert each model FK's `ondelete` equals the policy map (drift guard). Optional: assert SET-NULL FKs are nullable (Postgres requires it).

---

## Part 5 — Configuration Validation (hardening req #4, new)

**Backend** — `backend/app/core/config.py`: new `validate_security_config() -> None` called at the top of `lifespan` in `main.py` (before anything else). Verifies:
- `JWT_SECRET_KEY` present + ≥32 chars (delegates to existing `validate_jwt_secret`).
- `DATABASE_URL` non-empty.
- `FRONTEND_URL` valid (delegates to `validate_cors_origins`).
- `ACCESS_TOKEN_EXPIRE_MINUTES > 0`.
- `UPLOAD_DIR` exists or can be created (best-effort `mkdir(parents=True, exist_ok=True)`; on failure raise `SettingsError` with a clear message).
Fail-fast on any failure. Keeps existing `validate_trusted_hosts` / Sentry / threadpool steps intact (they already run in lifespan).

**Tests** — `backend/tests/test_config_validation.py`: each invalid config (short/empty JWT, empty DB URL, invalid FRONTEND_URL, expiry ≤0, unwritable upload dir) prevents startup; valid config passes.

---

## Part 6 — Final Review (hardening req #6)

After implementation, a final pass verifying: no duplicated auth logic (helper reused in all 3 sites), no new races (limiter atomic, revalidation non-overlapping), no resource leaks (SSE unsubscribe exactly once; no orphaned EventSource), no stale SSE connections, no unhandled exceptions (best-effort revalidation swallows DB errors), no security regressions (hashed-IP-only, image scope from F6.5 intact), no broken tests, no API contract changes. Documented in the deliverable.

---

## Verification (after each part + final)
- `cd backend && python -m pytest -q` (293 baseline + new tests; 3 expected skips)
- `cd frontend && npx tsc --noEmit && npx eslint src --ext .ts,.tsx --quiet && npx vitest run && npx vite build`
- `alembic upgrade head` → single head.

## Deliverable
`PHASE_F7_1_REPORT.md` — files modified, architectural decisions, the hardening deltas (non-overlapping revalidation, atomic limiter, hashed-IP-only, strict CORS, centralized config validation), SSE/CORS/rate-limit/FK/config details, test counts, lint/build output, verification evidence, final-review checklist.
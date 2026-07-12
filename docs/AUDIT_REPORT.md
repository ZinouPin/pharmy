# Pharmy — Technical & Security Audit Report

**Date:** 2026-07-12  
**Scope:** Full-stack codebase, infrastructure as code, CI/CD, deployment topology  
**Methodology:** Static analysis of committed source + docs + CI configurations. No live-probe or penetration test was performed.

---

## 1. Executive Summary

Pharmy is a privacy-first Algerian prescription marketplace connecting **patients** who hold a prescription photo with **approved pharmacists** who can fulfil it. Patients upload a time-boxed request (wilaya-scoped); pharmacists browse an anonymous feed and respond YES/NO; patients accept a YES response to complete the fulfilment loop. Admins approve pharmacist registrations, moderate users, and toggle maintenance mode. The system handles Algerian **phone numbers as primary identity** (format `0XXXXXXXXX`) and enforces **wilaya-level geo-targeting** (Algeria's 69 administrative divisions, codes 01–69) as its central privacy boundary. Built for deployment to any Linux VPS (Contabo, Hetzner, DigitalOcean, AWS EC2) on a Docker Compose stack with TLS, monitoring, and daily backups.

---

## 2. Functional Overview

### Roles

| Role | Statuses | Primary action |
|------|----------|----------------|
| **Patient** | `active` | Create request (photo + description), accept a pharmacist response, confirm fulfilment |
| **Pharmacist** | `pending` → `approved` / `rejected` / `suspended` | Browse anonymous active feed, respond YES/NO, view own response history |
| **Admin** | `active` | Approve/reject pharmacists, suspend/reactivate users, audit logs, maintenance toggle |

### Core workflows

1. **Patient registration** — phone, name, password → immediate `active` status. No email/phone verification step.
2. **Pharmacist registration** — phone, name, password, pharmacy_name, pharmacy_address, proof document (multipart) → `pending`. Admin reviews and approves/rejects.
3. **Create request** (patient) — upload prescription image (JPEG, max 10 MB, client-side redacted), optional description, wilaya selection (≥1), prescription mode (`full` / `specific`). TTL countdown starts.
4. **Feed** (pharmacist) — anonymous request list scoped to wilaya-set intersection. Respond YES/NO. Patient identity never revealed.
5. **Accept response** (patient) — pick a YES response → request enters `pending_fulfillment`. Either party may confirm fulfilment (max 2 cycles).
6. **Notifications** — fan-out on request creation, response received, acceptance, expiry, fulfilment confirm/undo. Delivered via SSE + polled REST.
7. **Admin actions** — approve/reject pharmacist, suspend/reactivate user, view audit logs, toggle maintenance mode.

---

## 3. Technical Architecture

### Stack as deployed

| Layer | Technology | Version (pinned) |
|-------|-----------|------------------|
| **Frontend** | React + TypeScript + Vite | 18.3 / 5.7 / 6.0 |
| **Backend** | FastAPI (Python) | 0.133.1 |
| **ORM** | SQLAlchemy | 2.0.51 |
| **Migrations** | Alembic | 1.18.4 |
| **Database** | PostgreSQL 16 Alpine | 16-alpine image |
| **Cache** | Redis 7 Alpine | 7-alpine image |
| **Web server** | nginx (TLS 1.2/1.3, HSTS, CSP) | 1.27-alpine |
| **Monitoring** | Prometheus + Grafana + Alertmanager | v2.55 / v11.3 |
| **Container host** | Docker Compose | v2.x |

### High-level data flow

```
Browser ──HTTPS──> nginx (port 443)
                     ├── /api/* ──proxy──> FastAPI (port 8000)
                     │                     ├── PostgreSQL 16 (port 5432, docker-internal)
                     │                     ├── Redis 7 (port 6379, docker-internal)
                     │                     └── Local filesystem (prescription images, proof docs)
                     ├── /assets/* ──static──> nginx-served prebuilt dist
                     └── / (SPA fallback) ──> index.html
```

### API design

- **REST over HTTP** — all endpoints under `/api/`. JWT Bearer token in `Authorization` header.
- **SSE** for real-time notifications at `/api/notifications/stream` — `fetch`-based reader (NOT `EventSource`) so the token stays in the header, not the URL.
- **Health**: `/health/live` (liveness, no DB), `/health/ready` (DB + Redis connectivity), `/health` (combined).
- **Metrics**: `/metrics` Prometheus endpoint restricted to docker-internal CIDR.

### Key privacy primitives

| Mechanism | Enforced at | File evidence |
|-----------|-------------|---------------|
| Wilaya set-intersection filter | Repository `_apply_wilaya_filter()` | `medication_request_repository.py:12` |
| Pharmacist image scope | Service `_pharmacist_may_view_request()` | `medication_request_service.py` |
| NO-response anonymisation | Service + schema nulls out name/address | `pharmacy_response_service.py` |
| Phone-perk gate | Service `_patient_for_pharmacist()` checks `phone_perk_granted` | `pharmacist_profile` model |
| Auth-before-status ordering | Confirm/undo endpoints check 403 before 409 | `medication_request_service.py` |

---

## 4. Data & Storage

### Entity model (key tables)

| Entity | Table | Key columns | Sensitivity |
|--------|-------|-------------|-------------|
| Users | `users` | `phone` (unique), `password_hash`, `role`, `status`, `token_version`, `default_wilaya_code` | **High** — phone is PII; password hash is credential |
| Pharmacist profiles | `pharmacist_profiles` | `pharmacy_name`, `pharmacy_address`, `wilaya_codes` (CSV), `phone_perk_granted`, `proof_document_path` | **High** — address + proof document |
| Medication requests | `medication_requests` | `patient_id`, `image_path`, `wilaya_codes`, `prescription_mode`, `status`, `expires_at`, `fulfillment_cycles` | **Critical** — prescription image (health data) |
| Pharmacy responses | `pharmacy_responses` | `request_id`, `pharmacist_id`, `response_status` (YES/NO) | Low — anonymised on patient-facing wire |
| Notifications | `notifications` | `user_id`, `type`, `title`, `message`, `is_read`, `created_at` | Low |
| Audit logs | `audit_logs` | `actor_user_id`, `action`, `entity_type`, `entity_id`, `details` | Medium — contains forensic data |
| Login attempts | `login_attempts` | `ip_hash` (salted SHA-256), `identifier`, `success` | Low — hashed IP, no plaintext |
| Upload attempts | `upload_attempts` | `ip_hash`, `identifier`, `kind` | Low |

### Data types stored

- **PII**: Phone numbers (`users.phone`), pharmacist name + address, patient name (name field is not exposed on pharmacist-facing surfaces)
- **Health data**: Prescription images (JPEG, stored on local filesystem under `UPLOAD_DIR`), optional medication description
- **Credentials**: bcrypt password hashes (passlib `bcrypt` scheme, rounds=12 default)
- **Forensic**: IP hashes (salted SHA-256, never raw), audit log of admin actions

### Backup & retention

| Aspect | Configuration |
|--------|---------------|
| Backup method | `pg_dump` (DB) + `tar` (uploads) + `sha256sum` manifest |
| Schedule | Daily 03:00 UTC (configurable `BACKUP_SCHEDULE`) |
| Retention | 14 days (`BACKUP_RETENTION_DAYS`) |
| Verification | SHA256 manifest check + `verify-backup.sh` smoke test |
| Off-host | Documented `rsync`/`rclone` procedure, not automated |
| Data purges | Login attempts: 30-day retention; notifications (read): 90-day retention; upload attempts: 24h; configurable |

### Caching strategy

| Cache | Backend | TTL | Notes |
|-------|---------|-----|-------|
| Auth info (user role/status/version) | Redis | 15 min (`CACHE_DEFAULT_TTL=300`) | Explicitly invalidated on suspend/reactivate/logout-all |
| Wilaya list (public) | Browser `sessionStorage` | 24h (versioned key `pharmy.wilayas.v2`) | Versioned to allow forced refresh on content change |
| Request feed / search | **None** — no-cache at API layer | N/A | Deliberate: response payload varies per-pharmacist (phone-perk) |
| Notifications list | **None** — no-cache at API layer | N/A | Deliberate: 304 breaks Axios `validateStatus` |
| Upload rate limit | Redis (atomic INCR+EXPIRE) | Per-window (1h) | Falls back to DB when Redis unavailable |

---

## 5. Security Analysis

### Authentication

| Control | Status | Details |
|---------|--------|---------|
| Credential hashing | **Implemented** ✅ | bcrypt via `passlib[bcrypt] 1.7.4` + `bcrypt 4.0.1` (`core/security.py:9`) |
| JWT signing | **Implemented** ✅ | HS256, configurable expiry (default 15 min), payload embeds `token_version` |
| Token revocation | **Implemented** ✅ | Atomic `UPDATE token_version` on logout-all + suspend (`user_repository.py`); every request compares version |
| Login rate limiting | **Implemented** ✅ | Per-IP (10/5min) + per-phone (5/5min) sliding window; 10-min lockout (`auth_service.py:138`) |
| Non-approved pharmacist denial | **Implemented** ✅ | Uniform 401 post-credential-verification (anti-enumeration) (`auth_service.py:269`) |
| MFA | **Missing** ⚠ | No TOTP, SMS code, or authenticator app for any role |
| Refresh tokens | **Missing** ⚠ | No refresh token rotation; single HS256 token must re-auth every 15 min |
| Password reset | **Missing** ⚠ | No password-reset flow exists |
| Phone / email verification | **Missing** ⚠ | Phone is claimed at registration with no verification step |

### Authorization

| Control | Status | Details |
|---------|--------|---------|
| Role-based access (RBAC) | **Implemented** ✅ | 5+ FastAPI dependency guards (`get_current_user`, `get_current_approved_pharmacist`, `require_pharmacist_write`, `require_admin`, `require_not_under_maintenance`) |
| Resource-level permissions | **Implemented** ✅ | Image scope (`_pharmacist_may_view_request`), NO-response anonymisation, auth-before-status on fulfilment |
| Permission boundary (privacy) | **Implemented** ✅ | Pharmacists never see patient identity; patients never see pharmacist identity on NO responses |
| Model-level FK policies | **Partial (migration-only)** ⚠ | `ondelete` cascades defined in Alembic migrations but not mirrored as model-level `ondelete` — SQLite test-DB `create_all` emits FKs without cascade policy |

### Data Protection

| Control | Status | Details |
|---------|--------|---------|
| Encryption in transit | **Implemented** ✅ | TLS 1.2/1.3 via nginx + Let's Encrypt; HSTS with 1-year max-age |
| Encryption at rest (DB) | **Not configured** ⚠ | No TDE or filesystem-level encryption documented; Postgres data dir is on docker volume |
| Credential hashing | **Implemented** ✅ | bcrypt round count = passlib default (12) |
| Field-level encryption | **Missing** ⚠ | Prescription images stored as plain files on disk; no envelope encryption |
| Docker secrets | **Implemented** ✅ | `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET_KEY` as Docker secrets (mode 600, `/run/secrets/`) |

### Input Validation

| Control | Status | Details |
|---------|--------|---------|
| SQL injection prevention | **Implemented** ✅ | SQLAlchemy ORM throughout; `LIKE` wildcards explicitly escaped in wilaya filter (`medication_request_repository.py:30`) |
| Pydantic schemas | **Implemented** ✅ | Every endpoint validated via Pydantic v2 models; phone regex `^0\d{9}$` enforced at both schema and service layers |
| File upload validation | **Implemented** ✅ | 10 MB cap (`MAX_IMAGE_BYTES`), JPEG-only redacted output, `_check_free_disk` barrier (`upload_rate_limiter.py:91`) |
| XSS prevention | **Implicit** ✅ | React's JSX auto-escapes; no `dangerouslySetInnerHTML` patterns in codebase |
| CSRF tokens | **Not needed** ✅ | Bearer token auth renders CSRF moot (implicit SameSite=Lax behavior) |
| API enum validation | **Implemented** ✅ | Admin user-list filters reject unknown `role`/`status` values with 400 (`admin.py`) |

### API Security

| Control | Status | Details |
|---------|--------|---------|
| CORS | **Implemented** ✅ | Origin allowlist from `FRONTEND_URL`, `_validate_single_origin()` checks scheme+host at startup (`config.py:277`) |
| Trusted Host header | **Implemented** ✅ | `TRUSTED_HOSTS` validated at startup; production fails if empty (`config.py:195`) |
| Rate limiting (upload) | **Implemented** ✅ | Dual-dimension sliding window (hashed-IP + identifier) via Redis/Db (`upload_rate_limiter.py`) |
| Global API rate limit | **Missing** ⚠ | No global RPS limit per user/IP across all endpoints |
| CORS startup validation | **Missing** ⚠ | CORS origins are validated syntactically but there is no `validate_cors_origins()` called at startup (known issue #5 from F6.5) |

### Dependency Security

| Control | Status | Details |
|---------|--------|---------|
| Dependency pinning | **Implemented** ✅ | `requirements.txt`: all 19 deps pinned; `package.json`: exact versions with `^` semver |
| Dependabot | **Implemented** ✅ | `.github/dependabot.yml` covers pip + npm + docker + actions; grouped PRs by framework |
| Trivy scan in CD | **Implemented** ✅ | `deploy.yml` blocks deploy if CRITICAL/HIGH CVEs found |
| SBOM + provenance | **Implemented** ✅ | Image metadata emitted in CD pipeline |

### Infrastructure Security

| Control | Status | Details |
|---------|--------|---------|
| Firewall (UFW) | **Implemented** ✅ | Only 22 (SSH), 80 (HTTP), 443 (HTTPS) open; Postgres/Redis/Backend on docker-internal network only |
| IDS/IPS (fail2ban) | **Implemented** ✅ | SSH + nginx-auth jails; 5 failures/10min → 1h ban (UFW banaction) |
| SSH hardening | **Implemented** ✅ | Root login disabled, password auth disabled, key-only; `MaxAuthTries=3` |
| nginx security headers | **Implemented** ✅ | HSTS, X-Content-Type-Options: nosniff, X-Frame-Options: DENY, COOP/COEP/CORP, restrictive CSP, Permissions-Policy, server tokens off |
| Network segmentation | **Implemented** ✅ | Monitoring stack on separate compose file; metrics restricted to docker-internal CIDR |
| TLS certificate management | **Implemented** ✅ | Let's Encrypt via certbot container; automated renewal + nginx reload hook |

### Secrets Management

| Control | Status | Details |
|---------|--------|---------|
| Docker secrets | **Implemented** ✅ | Read-only mount at `/run/secrets/<name>`; compose does NOT pass secrets as plain env vars |
| Startup validation | **Implemented** ✅ | `validate_jwt_secret()` rejects placeholders, empty strings, keys <32 chars; `validate_security_config()` runs at startup before serving (`config.py:305`) |
| `.gitignore` | **Implemented** ✅ | Covers `.env`, `.env.*` (except `.example`), `infra/secrets/`, `infra/certs/`, `infra/certbot/`, `infra/backup_storage/` |
| JWT secret rotation | **Missing** ⚠ | No key rotation runbook; single HS256 secret — rotating it invalidates ALL tokens immediately |

### Logging & Monitoring

| Control | Status | Details |
|---------|--------|---------|
| Application logging | **Implemented** ✅ | Structured JSON via `request_logging.py` middleware; request-id filter; configurable `LOG_FORMAT` + `LOG_LEVEL` |
| Sentry error tracking | **Implemented** ✅ | `before_send` strips `Authorization`, `Cookie`, `Set-Cookie`, `x-api-key` headers; drops expected client error codes (4xx); strips request body |
| Prometheus metrics | **Implemented** ✅ | 6 scrape targets (backend, postgres-exporter, redis-exporter, node-exporter, cadvisor, alertmanager) |
| Grafana dashboards | **Implemented** ✅ | 4 auto-provisioned dashboards (backend, host, postgres, redis) |
| Alerting rules | **Implemented** ✅ | 11 Prometheus rules: BackendDown, HighErrorRate, HighLatency, PostgresDown/HighConnections/ReplicationLag, RedisDown/HighEvictionRate, HostHighCpu/Memory/Disk, BackupMissing |
| Alert routing | **Implemented** ✅ | Alertmanager → Discord webhook via `alert_webhook.py`; provider-agnostic architecture |
| Healthchecks | **Implemented** ✅ | 10 health probes across all containers (see `PHASE_F8_PRODUCTION_REPORT.md:469`) |
| Audit trail | **Implemented** ✅ | Login success/failure, account lockout, token invalidation, admin actions all logged to `audit_logs` table |
| Audit log immutability proof | **Missing** ⚠ | No HMAC chain or append-only storage for audit logs |

### Compliance (GDPR / CCPA / HIPAA-adjacent)

| Element | Status | Details |
|---------|--------|---------|
| Privacy-by-design | **Primitives present** ✅ | Wilaya scoping, NO-response anonymisation, phone-perk gate, image scope, pharmacist identity hidden from patients |
| Data retention limits | **Implemented** ✅ | Login attempts (30d), notifications-read (90d), upload attempts (24h) |
| Data erasure (right-to-deletion) | **Missing** ⚠ | No user-facing account deletion or data erasure endpoint |
| DPA / DPO designation | **Not documented** ⚠ | **[REQUIRES INPUT]** |
| Consent mechanisms | **Not implemented** ⚠ | No cookie consent, no explicit data-processing consent during registration |
| Breach notification procedure | **Not documented** ⚠ | **[REQUIRES INPUT]** |
| RoPA (Record of Processing Activities) | **Not documented** ⚠ | **[REQUIRES INPUT]** |

---

## 6. Third-Party Integrations

| Service | Purpose | Data sent | Risk | Notes |
|---------|---------|-----------|------|-------|
| **Sentry** | Error monitoring + performance tracing | Error stacks, request metadata (body scrubbed, auth headers filtered) | **Low** | `before_send` drops PII; rate-limited by SDK |
| **Let's Encrypt** | TLS certificate issuance | Domain name + ACME challenge response | **Low** | Public CA; no sensitive data |
| **Discord webhook** | Alert notifications | Alert payloads (may include error messages) | **Low** | URL configured via `ALERT_WEBHOOK_URL` env var; consider rotating |
| **Prometheus / Grafana** | Metrics collection | Aggregated performance counters; no request payloads | **Low** | Restricted to docker-internal network |
| **Twilio** (stub only) | SMS notifications | (Not implemented — `SmsProvider` stub in `core/notifications.py`) | **N/A** | Would become **High** if activated (phone numbers + prescription notifications over SMS) |
| **AWS S3 / R2** (stub only) | Remote storage | (Not implemented — `S3Storage` stub in `core/storage.py`) | **N/A** | Would become **Medium** if activated (prescription images in cloud storage) |

---

## 7. Deployment & DevOps

### CI/CD pipeline

| Stage | Tool | File |
|-------|------|------|
| Lint (Python) | ruff + mypy | `backend-ci.yml` |
| Test (Python) | pytest (345 pass / 3 skip) | `backend-ci.yml` |
| TypeScript typecheck | `tsc --noEmit` | `frontend-ci.yml` |
| Lint (TS/JS) | ESLint (0 errors) | `frontend-ci.yml` |
| Test (frontend) | vitest (318 pass) | `frontend-ci.yml` |
| Build | Vite + Docker | `frontend-ci.yml` |
| Vulnerability scan | Trivy (CRITICAL/HIGH = 0) | `deploy.yml` |
| SBOM + provenance | Docker image metadata | `deploy.yml` |
| Deploy | rsync → compose pull → up -d → health gate | `deploy.yml` |
| Rollback | Restore previous image tag from `.current-tag` | `deploy.yml` |

### Environment separation

| Environment | Env vars | Secrets | TLS |
|-------------|----------|---------|-----|
| **Development** | `.env` local file | None (no Docker secrets) | None (HTTP) |
| **Production** | `.env.production` + Docker secrets | Docker secrets at `/run/secrets/` | Let's Encrypt |

**No staging environment is currently defined or documented.** The CD pipeline deploys directly from `main`/`master` to production with a health gate and auto-rollback.

### Monitoring stack

- **Prometheus** scrapes 6 targets, 30-day retention
- **Grafana** with 4 auto-provisioned dashboards
- **Alertmanager** with 11 alert rules → Discord webhook
- **Backup health** monitored via container healthcheck on `test -f .last-success`

---

## 8. Risk Assessment & Recommendations

### Top 5 security risks / technical debt items

| # | Risk | Rating | Description | Remediation |
|---|------|--------|-------------|-------------|
| **H-1** | **Single shared HMAC secret with no rotation procedure** | **Critical** | JWT_SECRET_KEY is a single static HS256 symmetric key shared across all tokens. If leaked, an attacker can forge tokens for any user indefinitely. No key-rotation runbook exists; rotating the secret invalidates all sessions instantly. | (a) Migrate to **RS256 or EdDSA** (asymmetric) so the signing key lives only on the issuer and the public key can be distributed safely. (b) Document a **key rotation procedure** that supports a grace window (accept tokens signed by the previous key during rotation). (c) Add a **startup check** that warns when the signing key is >90 days old. |
| **H-2** | **No MFA for any role** | **High** | Admins can approve pharmacists, suspend users, enable maintenance mode — all gated by a single bcrypt+JWT factor. A leaked admin token grants full platform control. | Implement **TOTP MFA** for admin accounts: require a 6-digit code from an authenticator app on every login. Extend to pharmacists as an optional second factor. The token-version invalidation mechanism already provides the revocation primitive. |
| **H-3** | **SSE stream does not re-validate suspension mid-connection** | **High** | Auth runs once at SSE connection open. A suspended or logout-all'd user keeps receiving push notifications until the periodic re-validation tick (default 45s). The window allows a brief notification leak. | Add **per-event auth re-validation** in the SSE loop: check `token_version` and `status` before emitting any notification event. Combine with the existing 45s re-validation for a defense-in-depth approach. |
| **M-1** | **CORS allowlist lacks a startup validation call** | **Medium** | `validate_cors_origins()` exists and validates origin syntax, but it is NOT called in the bootstrap path (`validate_security_config`). A misconfigured `FRONTEND_URL` could silently scope the application's CORS policy to an unintended origin. | Add `validate_cors_origins()` to `validate_security_config()` in `config.py`, consistent with the existing JWT + Hosts startup validators. |
| **M-2** | **Pharmacist proof-document upload has no per-IP rate limit** | **Medium** | The unauthenticated pharmacist registration upload path lacks the `UploadRateLimiter` that protects medication-request uploads. An attacker could fill the disk with proof documents from a single IP. | Apply the same `UploadRateLimiter` pattern to the pharmacist registration upload. Add `_check_free_disk()` barrier. See `upload_rate_limiter.py` for the existing implementation. |

### Additional items noted

- **Low — Password reset flow missing**: No mechanism for users to recover access after losing their password. Short-term: implement a phone-based reset using the existing `token_version` revocation.
- **Low — Audit-log immutability proof absent**: `audit_logs` table can be modified by anyone with DB access. Long-term: implement HMAC-chained audit entries or ship logs to an append-only sink.
- **Low — No global API rate limit**: Uploads are rate-limited; general CRUD is not. For a small-to-medium Algerian deployment this is acceptable risk but should be revisited if adoption scales.

---

## 9. Appendix

### A — Full dependency list (runtime)

#### Backend (`requirements.txt`)

| Package | Version | Purpose |
|---------|---------|---------|
| fastapi | 0.133.1 | Web framework |
| uvicorn[standard] | 0.41.0 | ASGI server |
| pydantic | 2.13.4 | Schema validation |
| pydantic-settings | 2.14.2 | Environment config |
| SQLAlchemy | 2.0.51 | ORM |
| psycopg[binary] | 3.3.4 | PostgreSQL driver |
| alembic | 1.18.4 | Migrations |
| passlib[bcrypt] | 1.7.4 | Password hashing |
| bcrypt | 4.0.1 | bcrypt primitive |
| python-jose[cryptography] | 3.5.0 | JWT encode/decode |
| email-validator | 2.3.0 | (legacy, unused in code) |
| python-multipart | 0.0.31 | File upload parsing |
| APScheduler | 3.11.2 | Scheduled jobs (expiry, cleanup) |
| prometheus-client | 0.25.0 | `/metrics` endpoint |
| sentry-sdk[fastapi] | 2.25.1 | Error monitoring |
| redis | 8.0.1 | Cache backend |

#### Frontend (`package.json`)

| Package | Version | Purpose |
|---------|---------|---------|
| react | 18.3.1 | UI framework |
| react-dom | 18.3.1 | DOM renderer |
| @tanstack/react-query | 5.62.7 | Server state + caching |
| axios | 1.7.9 | HTTP client |
| react-router-dom | 6.28.1 | Routing |
| react-hook-form | 7.54.2 | Form state |
| zod | 3.24.1 | Schema validation |
| @radix-ui/* | various | Accessible UI primitives |
| cmdk | 1.1.1 | Command palette (wilaya select) |
| @sentry/react | 10.63.0 | Error monitoring |
| tesseract.js | 5.1.1 | OCR (prescription extraction) |
| tailwindcss | 3.4.17 | CSS framework |
| vite | 6.0.7 | Build tool |
| vitest | 2.1.9 | Test runner |
| typescript | 5.7.2 | Language |

### B — Environment variables matrix

See `.env.example` (root-level) and `.env.production.example` for the full documented set. Key categories:

| Category | Variables | Secret? |
|----------|-----------|---------|
| Database | `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_HOST`, `POSTGRES_PORT` | Password only |
| Cache | `REDIS_URL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `CACHE_ENABLED`, `CACHE_DEFAULT_TTL` | Password only |
| JWT | `JWT_SECRET_KEY`, `JWT_ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES` | Key is secret |
| CORS | `FRONTEND_URL`, `TRUSTED_HOSTS`, `TRUST_PROXY_HEADERS`, `FORWARDED_ALLOW_IPS` | No |
| Sentry | `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` | DSN contains key |
| Monitoring | `MONITORING_ENABLED`, `PROMETHEUS_RETENTION_DAYS`, `GRAFANA_ADMIN_PASSWORD` | Grafana password |
| Alerting | `ALERT_WEBHOOK_URL`, `ALERT_ENVIRONMENT`, `ALERT_EMAIL_TO` | Webhook URL |
| Backup | `BACKUP_SCHEDULE`, `BACKUP_RETENTION_DAYS` | No |

### C — Glossary

| Term | Definition |
|------|------------|
| **Wilaya** | Algerian administrative division (69 codes, 01–69). Central geo-targeting primitive. |
| **SSE** | Server-Sent Events — HTTP-based unidirectional push channel for notifications. |
| **token_version** | Monotonically increasing integer on `users` table; embedded in JWT payload. Every protected route compares it to the DB value — mismatch = invalid token. Enables logout-all and session invalidation without a server-side denylist. |
| **HS256** | HMAC with SHA-256 — symmetric JWT signing algorithm. |
| **RS256** | RSA with SHA-256 — asymmetric JWT signing algorithm (recommended replacement for HS256). |
| **TOCTOU** | Time-of-check to time-of-use — race condition between a guard check and the protected operation. |
| **CSP** | Content Security Policy — HTTP response header that restricts which resources the browser may load. |
| **HSTS** | HTTP Strict-Transport-Security — instructs the browser to always use HTTPS for the domain. |
| **COOP/COEP** | Cross-Origin Opener Policy / Cross-Origin Embedder Policy — isolation headers against side-channel attacks. |
| **RPO / RTO** | Recovery Point Objective (max data loss) / Recovery Time Objective (max downtime). Current: 24h / 5–15 min. |

---

## Quick Reference Card

| Attribute | Value |
|-----------|-------|
| **App name** | Pharmy |
| **Type** | Patient-to-pharmacy prescription marketplace (Algeria) |
| **Frontend** | React 18 + TypeScript 5.7 + Vite 6 + TanStack Query 5 |
| **Backend** | FastAPI 0.133 (Python) + SQLAlchemy 2 + APScheduler |
| **Database** | PostgreSQL 16 |
| **Cache** | Redis 7 |
| **Auth** | bcrypt + HS256 JWT (15-min expiry, token_version revocation) |
| **Auth gaps** | No MFA, no refresh tokens, no password reset, no phone verification |
| **Secrets** | Docker secrets (`/run/secrets/`); startup validation; `.gitignore` covers all secret paths |
| **Transport security** | TLS 1.2/1.3, HSTS 1yr, CSP, COOP/COEP |
| **Infrastructure** | UFW (22/80/443), fail2ban, key-only SSH, Docker Compose |
| **Monitoring** | Prometheus + Grafana + 11 alert rules → Discord |
| **CI/CD** | GitHub Actions: lint → test → build → Trivy scan → deploy → health gate → auto-rollback |
| **Backup** | Daily `pg_dump` + uploads `tar`, 14-day retention, SHA256 verified |
| **Known missing** | Password reset, MFA, account deletion, DPA/DPO, staging environment, WAL archiving |
| **Top risks** | H-1: Single HMAC key (no rotation), H-2: No MFA, H-3: SSE revalidation gap |

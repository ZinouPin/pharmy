# ENGINEERING REMEDIATION ROADMAP

> **Generated:** 2026-06-30
> **Source:** PASS 1–10 Audit Reports
> **Target Audience:** Engineering Team
> **Status:** Draft — ready for sprint planning

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Engineering Dashboard](#2-engineering-dashboard)
3. [Master Priority Matrix](#3-master-priority-matrix)
4. [Master Task List](#4-master-task-list)
5. [Production Blockers](#5-production-blockers)
6. [Quick Wins](#6-quick-wins)
7. [Sprint Planning](#7-sprint-planning)
8. [Detailed Backlog](#8-detailed-backlog)
9. [File Impact Matrix](#9-file-impact-matrix)
10. [Dependency Graph](#10-dependency-graph)
11. [Testing Checklist](#11-testing-checklist)
12. [Release Plan](#12-release-plan)
13. [Risk Register](#13-risk-register)
14. [Progress Tracker](#14-progress-tracker)
15. [Engineering Metrics](#15-engineering-metrics)
16. [Definition of Done](#16-definition-of-done)
17. [Final Recommendation](#17-final-recommendation)

---

# 1 Executive Summary

## Current Engineering Maturity

**Overall Score: 6.5/10 (C+/B-) — Beta-to-Production transition**

The Pharmy codebase (12,000+ lines backend + 9,000+ lines frontend) is a well-architected modular monolith with a production-grade container stack, strict TypeScript frontend, and strong testing in specific areas (concurrency races, security boundaries, magic-byte upload validation). The project exhibits patterns of experienced engineering: correct transaction boundaries, atomic conditional UPDATEs for state transitions, reversible migrations, structured JSON logging, and a sophisticated cross-tab cache invalidation bus.

### Strengths
- **Frontend (8.0/10):** TanStack Query mastery with centralized `as const` key factory, optimistic updates with full rollback, SSE-integrated cache updates, cross-tab invalidation, strictest TypeScript config, comprehensive loading/error/empty states across 30 test files
- **Infrastructure:** Production-grade Dockerfile (non-root user, hash-pinned dependencies, health-checked), Docker Compose with service health gates, nginx with TLS 1.2/1.3 + HSTS + security headers
- **Database:** 11 reversible migrations, correct FK ON DELETE policies (5 CASCADE + 4 SET NULL), composite unique constraint preventing duplicate pharmacist responses, Postgres-advisory-lock migration safety
- **Testing:** 85 backend tests (pytest) with concurrency race tests, RBAC boundary tests, magic-byte upload validation; 239 frontend tests (vitest) with loading/error/empty state coverage

### Weaknesses
- **Security (5.5/10):** JWT secret + DB password committed in `.env` (critical), X-Forwarded-For spoofing bypass, TrustedHostMiddleware disabled by default, unhandled `IntegrityError` returns 500
- **Performance (5.0/10):** 47/48 endpoints are sync `def` in ~12-worker threadpool (~500 concurrent users ceiling), 4 missing critical indexes, `LIKE '%term%'` without `pg_trgm`, zero backend caching
- **Database constraints (gap within 7.2/10):** Zero CHECK constraints, zero ENUM types across all 8 tables — a medical-health app with no DB-level status/role validation
- **Operations:** No alerting, no APM/Sentry, no frontend CI, no deployment automation, no IaC

### Production Readiness
**Not ready today.** Four production blockers exist (Section 5), fixable in ~3.5 days. After a 2-week hardening sprint, the project is safe for beta deployment with <500 concurrent users.

---

# 2 Engineering Dashboard

| Area | Score | Status | Trend |
|------|:-----:|:------:|:-----:|
| Architecture | 6.5/10 | 🟡 | → |
| Backend | 7.0/10 | 🟢 | → |
| Frontend | 8.0/10 | 🟢 | → |
| Security | 5.5/10 | 🔴 | ↓ |
| Database | 7.2/10 | 🟢 | → |
| Performance | 5.0/10 | 🔴 | ↓ |
| Testing | 7.5/10 | 🟡 | → |
| DevOps & Operations | 7.0/10 | 🟡 | → |
| **Overall Engineering** | **6.5/10** | **🟡** | → |
| **Production Readiness** | **4/10** | **🔴** | ↓ |

### Status Legend
- 🟢 **Green (7.0+):** Production-grade. Deployable with confidence.
- 🟡 **Yellow (5.0-6.9):** Beta-grade. Needs targeted improvements.
- 🔴 **Red (<5.0):** MVP-grade. Must improve before production.

---

# 3 Master Priority Matrix

| Priority | Definition | Count | Total Effort |
|:--------:|-----------|:-----:|:------------:|
| **P0** | Blocks production deployment | 6 | ~4 days |
| **P1** | Fix immediately after launch (critical risk) | 12 | ~18 days |
| **P2** | Medium-term (next quarter) | 14 | ~30 days |
| **P3** | Technical debt (schedule in roadmap) | 12 | ~25 days |
| **P4** | Future improvements (nice-to-have) | 8 | ~30 days |
| **Total** | | **52** | **~107 engineering days** |

### P0 — Production Blockers (fix before any deployment)

| ID | Issue | Subsystem | Effort |
|:--:|-------|:---------:|:------:|
| P0-01 | `.env` committed with JWT secret + DB password | Security | 1 hr |
| P0-02 | Unhandled `IntegrityError` returns 500 on concurrent response | Backend | 0.5 day |
| P0-03 | Zero CHECK/ENUM constraints — all status/role fields unchecked | Database | 1 day |
| P0-04 | No alerting or error tracking — production errors invisible | Ops | 2 days |
| P0-05 | X-Forwarded-For spoofing bypass (without reverse proxy) | Security | 0.25 day |
| P0-06 | TrustedHostMiddleware disabled by default (`TRUSTED_HOSTS=""`) | Security | 0.25 day |

### P1 — Immediate (fix within 30 days)

| ID | Issue | Subsystem | Effort |
|:--:|-------|:---------:|:------:|
| P1-01 | TOCTOU race in `approve_pharmacist()` / `reject_pharmacist()` | Backend | 0.5 day |
| P1-02 | TOCTOU race in `suspend_user()` / `reactivate_user()` | Backend | 0.5 day |
| P1-03 | 4 missing critical indexes | Database | 0.5 day |
| P1-04 | `LIKE '%term%'` without `pg_trgm` index | Database | 0.5 day |
| P1-05 | 5 unbounded `.all()` queries — no pagination | Backend | 2 days |
| P1-06 | 47/48 sync `def` endpoints in ~12-worker threadpool | Backend | 2 days |
| P1-07 | No token auto-refresh — SessionExpiredDialog on every 401 | Auth | 5 days |
| P1-08 | No frontend CI — 239 tests never executed | CI/CD | 1 day |
| P1-09 | No backend `.gitignore` | DevOps | 5 min |
| P1-10 | `start-admin.bat` hardcodes admin credentials | Security | 0.25 day |
| P1-11 | No backend caching (zero Redis, zero ETags) | Performance | 5 days |
| P1-12 | Notification sound file not bundled (`sound.ts` references missing file) | Frontend | 0.5 day |

### P2 — Medium-term (30-90 days)

| ID | Issue | Subsystem | Effort |
|:--:|-------|:---------:|:------:|
| P2-01 | Add E2E tests (Playwright, 3 critical journeys) | Testing | 5 days |
| P2-02 | Add load tests (k6/Locust, 3 critical paths) | Testing | 3 days |
| P2-03 | Add deployment automation (GitHub Actions build+push+deploy) | Ops | 3 days |
| P2-04 | Add staging environment | Ops | 1 day |
| P2-05 | Add Sentry to frontend (backend done in P0-04) | Frontend | 1 day |
| P2-06 | Add 4 Prometheus alerting rules + Grafana dashboard (P0-04 extension) | Ops | 1 day |
| P2-07 | Reduce 15s polling → 30s, add `refetchIntervalInBackground: false` | Frontend | 0.5 day |
| P2-08 | Add `React.memo` to list item components | Frontend | 2 days |
| P2-09 | Add deadlock retry (`tenacity`) to critical write paths | Backend | 1 day |
| P2-10 | Add row-level locking (`SELECT ... FOR UPDATE`) to non-atomic paths | Backend | 1 day |
| P2-11 | Add version column + optimistic locking to `medication_requests` | Database | 1 day |
| P2-12 | No-cache headers + ETag support on list endpoints | Backend | 3 days |
| P2-13 | Add API contract tests (response shape validation) | Testing | 2 days |
| P2-14 | Add frontend API client tests (`client.ts`, `HttpError`) | Frontend | 1 day |

### P3 — Technical Debt (90-180 days)

| ID | Issue | Subsystem | Effort |
|:--:|-------|:---------:|:------:|
| P3-01 | Split `medication_request_service.py` (905 lines) | Backend | 2 days |
| P3-02 | Split `usePharmacistFeed.ts` (475 lines) | Frontend | 1 day |
| P3-03 | Migrate 63 backend + 169 frontend magic strings to enums | Both | 2 days |
| P3-04 | Replace 105 inline `HTTPException` raises with domain exceptions | Backend | 3 days |
| P3-05 | Add repository base class — 8 repos share `__init__(self, db)` | Backend | 1 day |
| P3-06 | Add service DI via `Depends()` — replace 54 hand-instantiations | Backend | 2 days |
| P3-07 | Replace custom i18n with `react-intl` / `i18next` | Frontend | 5 days |
| P3-08 | Add form persistence (sessionStorage draft save) | Frontend | 3 days |
| P3-09 | Add cross-tab auth sync via BroadcastChannel | Frontend | 2 days |
| P3-10 | Add migration `CONCURRENTLY` for production index builds | Database | 0.5 day |
| P3-11 | Add i18n tests (`t()` function, locale switching) | Frontend | 0.5 day |
| P3-12 | Add patient page + auth page component tests | Frontend | 3 days |

### P4 — Future Improvements (180+ days)

| ID | Issue | Subsystem | Effort |
|:--:|-------|:---------:|:------:|
| P4-01 | Add table partitioning for `login_attempts` + `audit_logs` | Database | 5 days |
| P4-02 | Add Kubernetes/Helm manifests | Ops | 7 days |
| P4-03 | Add OpenTelemetry for distributed tracing | Ops | 7 days |
| P4-04 | Add PWA support (service worker, offline indicator) | Frontend | 5 days |
| P4-05 | Add `react-window` / `@tanstack/virtual` for long lists | Frontend | 3 days |
| P4-06 | Add canary/flagger deployment | Ops | 7 days |
| P4-07 | Add refresh token mechanism (replace sessionStorage JWT) | Auth | 5 days |
| P4-08 | Add no-cache headers + ETag support on list endpoints (if deferred from P2) | Backend | 3 days |

---

# 4 Master Task List

| ID | Pri | Title | Subsystem | Est. Effort | Risk if Ignored | Dependencies | Verification |
|:--:|:---:|-------|:---------:|:-----------:|:---------------:|:------------:|:------------:|
| ENG-001 | P0 | Rotate JWT secret + DB password, remove `.env` from git | Security | 1 hr | Complete auth bypass; anyone with repo access forges tokens | None | Confirm `.env` not in `git log -p`; new creds work |
| ENG-002 | P0 | Catch `IntegrityError` in `respond_to_request()` → 409 | Backend | 0.5 day | Concurrent response returns 500 instead of 409 | None | Run `test_concurrency.py::test_duplicate_response_blocked` |
| ENG-003 | P0 | Add CHECK constraints + ENUMs for all status/role fields | Database | 1 day | Bug writing invalid status silently corrupts data in medical app | Migration testing | INSERT invalid status → constraint violation |
| ENG-004 | P0 | Add Sentry (backend) + 4 Prometheus alerting rules + Grafana | Ops | 2 days | Production outage goes undetected until user reports | None | Trigger test error → Sentry captures; simulate failure → alert fires |
| ENG-005 | P0 | Fix X-Forwarded-For spoofing — require reverse proxy | Security | 0.25 day | IP rate limit bypass via spoofed header | None | Send spoofed header → rate limiter uses $remote_addr |
| ENG-006 | P0 | Fix TrustedHostMiddleware — set default `TRUSTED_HOSTS` | Security | 0.25 day | Host header injection vulnerability | None | Send wrong Host header → 400 |
| ENG-007 | P1 | Fix TOCTOU in `approve_pharmacist()` — `UPDATE WHERE status='pending'` | Backend | 0.5 day | Concurrent approve+reject silently overwrites each other | None | Run admin approve+reject concurrently → one wins, one fails |
| ENG-008 | P1 | Fix TOCTOU in `suspend_user()` — `UPDATE WHERE status=<expected>` | Backend | 0.5 day | Concurrent suspend+reactivate silently overwrites | None | Run suspend+reactivate concurrently → one wins, one fails |
| ENG-009 | P1 | Add 4 missing indexes (PASS 4) | Database | 0.5 day | Queries force full table scans as data grows | Migration | `EXPLAIN ANALYZE` before/after shows index scan |
| ENG-010 | P1 | Add `pg_trgm` index on `medication_requests.description` | Database | 0.5 day | `LIKE '%term%'` is O(n) seq-scan | Migration | `EXPLAIN ANALYZE` before/after shows bitmap scan |
| ENG-011 | P1 | Add pagination to 5 unbounded `.all()` endpoints | Backend | 2 days | OOM crash at sufficient scale on audit/users/notifications | Frontend update on some endpoints | Query with page=2 returns correct offset |
| ENG-012 | P1 | Convert 47 sync `def` endpoints to `async def` | Backend | 2 days | Threadpool saturates at ~120 req/sec; 500 user ceiling | None | Load test before/after shows throughput increase |
| ENG-013 | P1 | Add token auto-refresh (backend + frontend) | Auth | 5 days | Users get SessionExpiredDialog mid-session on token expiry | Backend refresh endpoint + frontend interceptor | Expire token → auto-refresh → request retries transparently |
| ENG-014 | P1 | Add frontend CI workflow (lint + test + build) | CI/CD | 1 day | 239 frontend tests never executed in CI | None | Push frontend-only PR → CI runs tests |
| ENG-015 | P1 | Add `backend/.gitignore` with `.env`, `__pycache__/`, etc. | DevOps | 5 min | Future `.env` commits not prevented | None | `git add backend/.env` is blocked |
| ENG-016 | P1 | Remove hardcoded admin creds from `start-admin.bat` | Security | 0.25 day | Default admin credentials documented in batch file | None | `start-admin.bat` references env var instead |
| ENG-017 | P1 | Add Redis caching for feed + dashboard endpoints | Performance | 5 days | Every request hits DB; feed is most frequent query | Redis setup in Docker Compose | Cache hit returns data without DB query |
| ENG-018 | P1 | Bundle notification sound via Vite assets | Frontend | 0.5 day | Sound silently fails when file is missing from `public/` | None | Import in `sound.ts` via `new URL(...)`; confirm bundled |
| ENG-019 | P2 | Add E2E tests — Playwright, 3 critical journeys | Testing | 5 days | API contract breaks go undetected until runtime | None | All 3 journeys pass in CI |
| ENG-020 | P2 | Add load tests — k6, 3 critical paths | Testing | 3 days | Performance regressions undetected | Deployment of test environment | Load test results in CI artifact |
| ENG-021 | P2 | Add deployment automation — GH Actions build+push+deploy | Ops | 3 days | Manual `docker compose up -d` on server; no rollback | Docker registry | Push to main → new version deploys to staging |
| ENG-022 | P2 | Add staging environment (Docker Compose variant) | Ops | 1 day | Every deployment is production-first | None | Staging URL accessible, runs alongside prod |
| ENG-023 | P2 | Add Sentry to frontend | Frontend | 1 day | Frontend JS errors invisible (P0-04 covered backend only) | None | Trigger render error → Sentry captures |
| ENG-024 | P2 | Add Prometheus alerting rules + Grafana dashboard | Ops | 1 day | No automated detection of production issues | P0-04 (Sentry + metrics) | Simulate failure → alert fires; dashboard shows data |
| ENG-025 | P2 | Reduce 15s polling to 30s + `refetchIntervalInBackground: false` | Frontend | 0.5 day | 24+ requests/min/user with 3 tabs (PASS 7) | None | Network tab shows 30s intervals; tab hidden stops polling |
| ENG-026 | P2 | Add `React.memo` to FeedItem, RequestCard, NotificationRow, AdminUserRow | Frontend | 2 days | Cascade re-renders on every parent update (PASS 7) | None | React DevTools profiler shows no unnecessary renders |
| ENG-027 | P2 | Add deadlock retry via `tenacity` to critical write paths | Backend | 1 day | Scheduler + user concurrent access → deadlock → 500 | None | Force deadlock in test → retry succeeds |
| ENG-028 | P2 | Add `SELECT ... FOR UPDATE` to non-atomic read-then-write paths | Backend | 1 day | Race conditions on extend_request, approve_pharmacist (PASS 8) | None | Concurrent calls → serialized correctly |
| ENG-029 | P2 | Add version column + optimistic locking to `medication_requests` | Database | 1 day | Non-status updates (extend) have no concurrent protection | Migration | Version conflict → 409 instead of silent overwrite |
| ENG-030 | P2 | Add no-cache headers + ETag support on list endpoints | Backend | 3 days | Browsers cache stale data; no conditional requests | None | 304 response when data unchanged |
| ENG-031 | P2 | Add API contract tests | Testing | 2 days | Backend schema changes silently break frontend | None | CI fails if response shape changes |
| ENG-032 | P2 | Add frontend API client tests (`client.ts`, `HttpError`) | Frontend | 1 day | Axios interceptors, token injection, error normalization untested | None | All interceptor paths covered |
| ENG-033 | P3 | Split `medication_request_service.py` (905 → ~300 lines) | Backend | 2 days | Single service handles CRUD + upload + state machine + notifications | Testing coverage | Existing tests pass without modification |
| ENG-034 | P3 | Split `usePharmacistFeed.ts` (475 → ~150 lines) | Frontend | 1 day | God hook combines feed + detail + responses + history + analytics | Testing coverage | Existing tests pass without modification |
| ENG-035 | P3 | Migrate 232 magic strings to runtime enums (backend + frontend) | Both | 2 days | Status/role values are string literals; no compile-time safety | None | Enum member used instead of string literal throughout |
| ENG-036 | P3 | Replace 105 inline `HTTPException` with domain exceptions | Backend | 3 days | Services coupled to HTTP layer; can't reuse outside API | None | Custom exception raised instead of HTTPException in services |
| ENG-037 | P3 | Add repository base class/interface (Protocol) | Backend | 1 day | 8 repos duplicate `__init__(self, db: Session)` | None | All repos inherit from BaseRepository |
| ENG-038 | P3 | Add service DI via `Depends()` — replace 54 hand-instantiations | Backend | 2 days | Every route calls `ServiceClass(db)`; hard to test in isolation | P3-05 (repository interfaces) | Services injectable via `Depends()` in router |
| ENG-039 | P3 | Replace custom i18n with `react-intl` / `i18next` | Frontend | 5 days | 625+ manual dot-path keys; FR/AR stubs return English; no tooling | None | All `t()` calls work with new library |
| ENG-040 | P3 | Add form persistence (sessionStorage draft) | Frontend | 3 days | Navigating away from long form loses all input | None | Refresh mid-form → form restored |
| ENG-041 | P3 | Add cross-tab auth sync via BroadcastChannel | Frontend | 2 days | Login/logout in one tab doesn't affect another | None | Logout in Tab A → Tab B redirects to login |
| ENG-042 | P3 | Add migration `CONCURRENTLY` for production index builds | Database | 0.5 day | Non-CONCURRENTLY index build locks table for writes | None | Index builds without blocking concurrent writes |
| ENG-043 | P3 | Add i18n tests | Frontend | 0.5 day | `t()` function, locale switching, interpolation untested | None | All edge cases covered |
| ENG-044 | P3 | Add patient page + auth page component tests | Frontend | 3 days | Login, register, request-detail, dashboard pages have no tests | None | All states (loading/error/empty/success) covered |
| ENG-045 | P4 | Add table partitioning for `login_attempts` + `audit_logs` | Database | 5 days | Append-only tables grow unbounded; retention cleanup can't keep up | Migration | Partition pruning in `EXPLAIN` for time-range queries |
| ENG-046 | P4 | Add Kubernetes/Helm manifests | Ops | 7 days | No auto-scaling, rolling updates, or self-healing | Docker registry | `kubectl apply` deploys all services |
| ENG-047 | P4 | Add OpenTelemetry for distributed tracing | Ops | 7 days | No visibility into request flow across frontend → backend → DB | None | Trace visible in Jaeger/Zipkin |
| ENG-048 | P4 | Add PWA support (service worker + offline indicator) | Frontend | 5 days | 100% online-dependent; no offline fallback | None | App loads offline with cached shell |
| ENG-049 | P4 | Add `react-window` virtualization for long lists | Frontend | 3 days | `.map()` on 200+ items causes DOM bloat | None | 10,000 items render with <20 DOM nodes |
| ENG-050 | P4 | Add canary/flagger deployment | Ops | 7 days | No progressive delivery; every deploy is full cutover | K8s (ENG-046) | Canary receives 10% traffic; auto-rollback on errors |
| ENG-051 | P4 | Add refresh token mechanism | Auth | 5 days | Long-lived JWT with no rotation (PASS 7 finding) | None | 2 tokens: short-lived access + long-lived refresh |
| ENG-052 | P4 | Add no-cache headers + ETag (if deferred from P2-12) | Backend | 3 days | (See ENG-030) | None | 304 on unchanged data |

---

# 5 Production Blockers

## Blocker 1: `.env` committed with credentials

| Field | Detail |
|-------|--------|
| **ID** | ENG-001 |
| **Priority** | P0 — Critical |
| **Problem** | `backend/.env` contains `JWT_SECRET_KEY` and `DATABASE_URL` (with password `mikouess123`) in plaintext, committed to git. |
| **Why it blocks** | Anyone with repo access can: (a) forge valid JWT tokens for any user (complete auth bypass), (b) connect directly to the database. This is an active, exploitable credential leak. |
| **Files involved** | `backend/.env` (remove from git), `backend/.dockerignore` (already excludes `.env`), `backend/Dockerfile` (uses env vars) |
| **Fix** | 1. `git rm --cached backend/.env`<br>2. `git filter-branch --tree-filter 'rm -f backend/.env' HEAD`<br>3. Add `backend/.gitignore` with `.env` entry<br>4. Generate new JWT secret: `openssl rand -hex 64`<br>5. Change DB password<br>6. Update `.env.example` with placeholder (already done)<br>7. Force-push rewritten history (coordinate with team) |
| **Testing** | Confirm `.env` no longer appears in `git log -p -- backend/.env`. Confirm new credentials work in dev environment. |
| **Effort** | 1 hour |
| **Owner** | Security Lead |
| **Exit criteria** | Repository has zero committed secrets. New credentials deployed. `.gitignore` prevents future leaks. |

## Blocker 2: Unhandled `IntegrityError` on concurrent response

| Field | Detail |
|-------|--------|
| **ID** | ENG-002 |
| **Priority** | P0 — Critical |
| **Problem** | `PharmacyResponseService.respond_to_request()` checks uniqueness manually (TOCTOU window), then inserts. A concurrent request between check and insert hits the DB unique constraint, surfacing as an unhandled `IntegrityError` → 500 Internal Server Error. |
| **Why it blocks** | Two pharmacists responding simultaneously: one succeeds, the other sees "Something went wrong" with a request ID. This is a poor UX and a known race condition. |
| **Files involved** | `backend/app/services/pharmacy_response_service.py:58-131` (respond_to_request) |
| **Fix** | Catch `IntegrityError` (from SQLAlchemy) in `respond_to_request()` and raise `HTTPException(status_code=409, detail="You have already responded to this request.")`. Remove the manual uniqueness check (lines 76-78) — the DB constraint is sufficient. |
| **Testing** | Run `test_concurrency.py::test_duplicate_response_blocked` — it already tests this exact scenario against SQLite (passes). Run the same scenario manually against PostgreSQL. |
| **Effort** | 0.5 day |
| **Owner** | Backend Engineer |
| **Exit criteria** | Two concurrent responses from the same pharmacist: one returns 201, the other returns 409 (not 500). All existing concurrency tests pass. |

## Blocker 3: Zero database-level constraints on status/role fields

| Field | Detail |
|-------|--------|
| **ID** | ENG-003 |
| **Priority** | P0 — Critical |
| **Problem** | All 8 tables have zero `CheckConstraint` and zero ENUM types. Status fields (`users.role`, `users.status`, `medication_requests.status`, `pharmacy_responses.response_status`, `notification.type`) are `String(20)` with no DB-level validation. A bug writing `"fulfiled"` instead of `"fulfilled"` silently corrupts data. |
| **Why it blocks** | Medical-health application handling prescription data with no database-level safety net for any business rule. Application code is the only line of defense against invalid state. |
| **Files involved** | All 8 model files in `backend/app/models/`. Migration files in `backend/alembic/versions/`. |
| **Fix** | Create a new migration that:<br>1. Defines ENUM types: `user_role`, `user_status`, `request_status`, `response_status`, `notification_type`<br>2. Alters columns to use ENUM types<br>3. Adds `CheckConstraint` as defense-in-depth (PostgreSQL allows both)<br>4. Does NOT use `ALTER TYPE ... ADD VALUE` pattern — creates new type, casts old data, drops old column |
| **Testing** | Migration test: `INSERT INTO users (role) VALUES ('invalid_role')` → constraint violation. All existing tests pass. |
| **Effort** | 1 day |
| **Owner** | Database Engineer |
| **Exit criteria** | All status/role columns have CHECK constraints or ENUM types. Invalid INSERT fails at DB level. Migration is reversible. |

## Blocker 4: No alerting or error tracking

| Field | Detail |
|-------|--------|
| **ID** | ENG-004 |
| **Priority** | P0 — Critical |
| **Problem** | The application has Prometheus metrics and structured logging but: (a) zero alerting rules, (b) zero error tracking (Sentry/APM), (c) zero dashboards. A production outage, scheduler failure, or error spike goes completely undetected until a user reports it. |
| **Why it blocks** | Production operation without monitoring is blind. The security model depends on detecting anomalies; the performance model depends on measuring latency; the reliability model depends on detecting failures. Without alerting, none of these feedback loops exist. |
| **Files involved** | `backend/app/core/metrics.py` (metrics exist — needs alerting rules). `backend/app/main.py` (global exception handler — needs Sentry integration). No Sentry DSN in config. |
| **Fix** | 1. Add `sentry-sdk` to `requirements.txt`<br>2. Add Sentry init to FastAPI lifespan (with `traces_sample_rate=0.1`)<br>3. Add `SENTRY_DSN` env var to config<br>4. Add 4 Prometheus alerting rules: `HighErrorRate`, `SchedulerFailure`, `HighLatencyP99`, `LowDiskSpace`<br>5. Create Grafana dashboard JSON (import HTTP + scheduler panels)<br>6. Document alert thresholds + notification channels (Slack/PagerDuty) |
| **Testing** | 1. Trigger a test 500 error → confirm Sentry captures it with full stack trace + request_id<br>2. Simulate scheduler failure → confirm Prometheus alert fires<br>3. Import Grafana dashboard → confirm metrics visible |
| **Effort** | 2 days |
| **Owner** | DevOps/SRE Engineer |
| **Exit criteria** | Sentry captures backend errors. Prometheus alerting rules exist and fire. Grafana dashboard shows HTTP metrics + scheduler health. Alert notification channel configured. |

## Blocker 5: X-Forwarded-For spoofing bypass

| Field | Detail |
|-------|--------|
| **ID** | ENG-005 |
| **Priority** | P0 |
| **Problem** | The IP-based rate limiter in `AuthService._enforce_limits()` trusts `request.client.host` directly. Without a reverse proxy stripping `X-Forwarded-For`, an attacker can spoof their IP and bypass the rate limit. |
| **Why it blocks** | The brute-force protection is the primary defense against credential stuffing. If it can be bypassed via spoofed headers, the security model is broken. |
| **Files involved** | `backend/app/services/auth_service.py` (rate limiter reads client IP). `backend/nginx/nginx.conf:114-118` (proxy sets `X-Real-IP` from `$remote_addr`, stripping spoofed headers). |
| **Fix** | 1. Document that production requires nginx reverse proxy (already in Docker Compose)<br>2. In the rate limiter, read IP from `X-Real-IP` or `X-Forwarded-For` header set by nginx, NOT from `request.client.host`<br>3. Add middleware that rejects requests with multiple `X-Forwarded-For` headers when no proxy is configured |
| **Testing** | Send request with spoofed `X-Forwarded-For: 1.2.3.4` through direct connection → rate limiter uses actual client IP, not spoofed value. Send through nginx → `X-Real-IP` trusted. |
| **Effort** | 0.25 day |
| **Owner** | Backend Engineer |
| **Exit criteria** | Rate limiter reads trusted IP header. Spoofed headers are ignored. Nginx config sets `X-Real-IP` correctly. |

## Blocker 6: TrustedHostMiddleware disabled by default

| Field | Detail |
|-------|--------|
| **ID** | ENG-006 |
| **Priority** | P0 |
| **Problem** | `TrustedHostMiddleware` is only added when `TRUSTED_HOSTS` env var is non-empty (PASS 3). The default (`""`) means the middleware is not installed, exposing the app to host header injection attacks. |
| **Why it blocks** | Host header injection can be used for cache poisoning, password reset poisoning, and SSRF. For an app handling health data, this is unacceptable. |
| **Files involved** | `backend/app/main.py:100-102` (conditional middleware). `backend/app/core/config.py:48` (default `""`). |
| **Fix** | Change default `TRUSTED_HOSTS` to `["pharmy.com", "api.pharmy.com"]` or similar. Document that developers should override for local dev. |
| **Testing** | Send request with wrong `Host` header → 400 Bad Request. Send request with correct host → 200. |
| **Effort** | 0.25 day |
| **Owner** | Backend Engineer |
| **Exit criteria** | `TrustedHostMiddleware` is always installed. Requests with unexpected `Host` headers are rejected. Dev environment has documented override. |

---

# 6 Quick Wins

Tasks requiring less than 1 day, sorted by ROI.

| ID | Task | Effort | ROI | Risk Reduced |
|:--:|------|:------:|:---:|:-----------:|
| ENG-001 | Rotate JWT secret + DB password, remove `.env` from git | 1 hr | **Infinite** | Complete auth bypass |
| ENG-005 | Fix X-Forwarded-For spoofing | 0.25 day | **Critical** | Brute-force bypass |
| ENG-006 | Fix TrustedHostMiddleware default | 0.25 day | **Critical** | Host header injection |
| ENG-015 | Add `backend/.gitignore` | 5 min | **High** | Future secret leaks |
| ENG-002 | Catch IntegrityError → 409 | 0.5 day | **High** | 500 on race condition |
| ENG-009 | Add 4 missing indexes | 0.5 day | **High** | Full table scans |
| ENG-010 | Add `pg_trgm` index | 0.5 day | **High** | O(n) seq scan on search |
| ENG-007 | Fix TOCTOU in approve_pharmacist | 0.5 day | **High** | Concurrent overwrite |
| ENG-008 | Fix TOCTOU in suspend_user | 0.5 day | **High** | Concurrent overwrite |
| ENG-003 | Add CHECK/ENUM constraints | 1 day | **High** | Silent data corruption |
| ENG-016 | Remove hardcoded admin creds | 0.25 day | **Medium** | Default creds in batch file |
| ENG-018 | Bundle notification sound | 0.5 day | **Medium** | Silent sound failure |
| ENG-025 | Reduce 15s polling → 30s | 0.5 day | **Medium** | Unnecessary API load |
| ENG-014 | Add frontend CI | 1 day | **High** | Untested frontend PRs |
| ENG-042 | Add migration CONCURRENTLY | 0.5 day | **Medium** | Write-blocking index builds |
| ENG-043 | Add i18n tests | 0.5 day | **Low** | i18n untested |

**Total quick wins effort: ~6 engineering days** for 16 tasks with high-to-critical ROI.

---

# 7 Sprint Planning

## Sprint 1 — Security & Production Blockers (Week 1)

**Goal:** Fix all 6 production blockers. Make the project safe to deploy.

| Day | Tasks | Owner |
|:---:|-------|:-----:|
| **Mon** | ENG-001: Rotate JWT secret, remove `.env` from git, add `.gitignore` | Security |
| | ENG-005: Fix X-Forwarded-For spoofing | Backend |
| | ENG-006: Fix TrustedHostMiddleware default | Backend |
| **Tue** | ENG-002: Catch IntegrityError → 409 in `respond_to_request()` | Backend |
| | ENG-016: Remove hardcoded admin creds from `start-admin.bat` | Backend |
| | ENG-007: Fix TOCTOU in `approve_pharmacist()` | Backend |
| **Wed** | ENG-008: Fix TOCTOU in `suspend_user()` | Backend |
| | ENG-003: Add CHECK/ENUM migration (part 1: ENUM types) | Database |
| **Thu** | ENG-003: Add CHECK/ENUM migration (part 2: alter columns, constraints) | Database |
| | ENG-018: Bundle notification sound | Frontend |
| **Fri** | ENG-004: Add Sentry (backend) + 4 Prometheus alerting rules | DevOps |

**Total: ~5 engineering days** (1 security + 2 backend + 1 database + 1 DevOps)

**Risk:** Low. All tasks are independent, well-scoped, and have clear acceptance criteria.

**Expected score improvement:** Security 5.5 → 7.0. Database 7.2 → 8.0.

---

## Sprint 2 — Performance & CI/CD (Week 2)

**Goal:** Remove immediate performance bottlenecks. Close critical CI/CD gaps.

| Day | Tasks | Owner |
|:---:|-------|:-----:|
| **Mon** | ENG-009: Add 4 missing indexes (migration) | Database |
| | ENG-010: Add `pg_trgm` index (migration) | Database |
| | ENG-014: Add frontend CI workflow | Frontend |
| **Tue** | ENG-011: Add pagination to 5 unbounded `.all()` endpoints (backend) | Backend |
| **Wed** | ENG-011: Add pagination (frontend updates for changed endpoints) | Frontend |
| | ENG-012: Begin sync→async conversion (auth + health endpoints first) | Backend |
| **Thu** | ENG-012: Continue async conversion (medication requests + responses) | Backend |
| **Fri** | ENG-012: Complete async conversion (admin + notifications + scheduler) | Backend |
| | ENG-025: Reduce 15s polling → 30s, `refetchIntervalInBackground: false` | Frontend |

**Total: ~5 engineering days** (2 backend + 2 frontend + 1 database)

**Risk:** Low-Medium. Async conversion carries regression risk — must be paired with load testing (Sprint 3).

**Expected score improvement:** Performance 5.0 → 6.5. DevOps 7.0 → 7.5.

---

## Sprint 3 — Testing Maturity & Monitoring (Week 3)

**Goal:** Add missing testing infrastructure. Complete monitoring setup.

| Day | Tasks | Owner |
|:---:|-------|:-----:|
| **Mon** | ENG-032: Add frontend API client tests (`client.ts`, `HttpError`) | Frontend |
| | ENG-023: Add Sentry to frontend | Frontend |
| **Tue** | ENG-024: Add Grafana dashboard + alerting rules (complete P0-04) | DevOps |
| | ENG-031: Add API contract tests (response shape validation) | QA |
| **Wed** | ENG-019: Begin E2E tests (Playwright setup + Auth journey) | QA |
| **Thu** | ENG-019: E2E tests (Patient Create → Pharmacist Respond → Accept journey) | QA |
| **Fri** | ENG-019: E2E tests (Admin Approval workflow) | QA |
| | ENG-020: Add load tests (k6, feed + response + search paths) | QA |

**Total: ~5 engineering days** (1 frontend + 1 DevOps + 3 QA)

**Risk:** Low. All tasks are additive (no production code changes). The main risk is flaky E2E tests.

**Expected score improvement:** Testing 7.5 → 8.5. DevOps 7.5 → 8.0.

---

## Sprint 4 — Technical Debt & Performance (Week 4)

**Goal:** Begin architecture debt reduction. Add Redis caching.

| Day | Tasks | Owner |
|:---:|-------|:-----:|
| **Mon** | ENG-017: Add Redis to Docker Compose + configure cache | DevOps |
| **Tue** | ENG-017: Cache feed + dashboard endpoints (backend) | Backend |
| **Wed** | ENG-026: Add `React.memo` to list item components | Frontend |
| | ENG-030: Add no-cache headers + ETag support | Backend |
| **Thu** | ENG-033: Begin splitting `medication_request_service.py` | Backend |
| **Fri** | ENG-034: Split `usePharmacistFeed.ts` | Frontend |

**Total: ~5 engineering days** (2.5 backend + 1.5 frontend + 1 DevOps)

**Risk:** Medium. Service splitting may reveal hidden coupling. Redis cache invalidation edge cases.

**Expected score improvement:** Performance 6.5 → 7.5. Maintainability 6.5 → 7.0.

---

## Cumulative Progress After 4 Sprints

| Metric | Before | After | Improvement |
|--------|:------:|:-----:|:-----------:|
| Security | 5.5 | 7.5 | +2.0 |
| Performance | 5.0 | 7.5 | +2.5 |
| Testing | 7.5 | 8.5 | +1.0 |
| Database | 7.2 | 8.5 | +1.3 |
| DevOps | 7.0 | 8.0 | +1.0 |
| Maintainability | 6.5 | 7.0 | +0.5 |
| **Overall** | **6.5** | **8.0** | **+1.5** |
| **Production readiness** | **4/10** | **8/10** | **+4.0** |

---

# 8 Detailed Backlog

## ENG-001 — Rotate JWT secret + DB password, remove `.env` from git

| Field | Detail |
|-------|--------|
| **Priority** | P0 |
| **Subsystem** | Security |
| **Background** | `backend/.env` was committed to the repository. It contains `JWT_SECRET_KEY=dev-only-secret-9f8a7c6b...` and `DATABASE_URL=postgresql+psycopg://postgres:mikouess123@localhost:8090/pharmy`. The `.dockerignore` correctly excludes `.env` from Docker builds, but git does not. |
| **Current implementation** | Credentials in plaintext in version control. No `.gitignore` in `backend/` root. |
| **Required implementation** | 1. Remove `.env` from git tracking (`git rm --cached backend/.env`)<br>2. Purge from git history (`git filter-branch` or `git filter-repo`)<br>3. Add `backend/.gitignore` with `.env`, `__pycache__/`, `*.py[cod]`, `.pytest_cache/`, `.coverage`, `venv/`, `.venv/`<br>4. Generate new JWT secret: `openssl rand -hex 64`<br>5. Change PostgreSQL password<br>6. Update all team members' local `.env` files<br>7. Force-push rewritten history (coordinate with team; all local clones must be re-cloned) |
| **Files affected** | `backend/.env` (delete), `backend/.gitignore` (create), `backend/.dockerignore` (verify `.env` already excluded) |
| **Acceptance criteria** | 1. `git log -p -- backend/.env` returns empty<br>2. New JWT secret is 128 hex chars, not in any git history<br>3. New DB password is not in any git history<br>4. `backend/.gitignore` prevents `git add backend/.env`<br>5. Development environment works with new credentials |
| **Regression tests** | All 85 backend tests pass. Manual auth flow (register → login → access protected endpoint) works. |
| **Rollback plan** | Restore old credentials from password manager (must be saved before rotation). Revert `.gitignore` creation. |
| **Effort** | 1 hour |
| **Risk level** | Low (git filter-branch is well-understood; credential rotation is standard) |
| **Dependencies** | None |
| **Definition of Done** | ✅ `.env` removed from git history<br>✅ `backend/.gitignore` created and committed<br>✅ New JWT secret deployed to all environments<br>✅ New DB password deployed to all environments<br>✅ All tests pass |

---

## ENG-002 — Catch IntegrityError → 409 in `respond_to_request()`

| Field | Detail |
|-------|--------|
| **Priority** | P0 |
| **Subsystem** | Backend — Pharmacy Response |
| **Background** | `PharmacyResponseService.respond_to_request()` at `pharmacy_response_service.py:58-131` manually checks uniqueness (lines 76-78) then inserts (line 98). Between the check and insert, a concurrent request can slip through, hitting the DB composite unique constraint `uq_response_request_pharmacist`. The unhandled `IntegrityError` propagates to the global exception handler and returns a 500 with a request ID. |
| **Current implementation** | ```python
existing = self.response_repo.get_by_request_and_pharmacist(request_id, pharmacist.id)
if existing:
    raise HTTPException(409, ...)
# ... create response
self.db.flush()  # IntegrityError if concurrent request raced
``` |
| **Required implementation** | ```python
try:
    response = PharmacyResponse(...)
    self.db.add(response)
    self.db.flush()
except IntegrityError:
    self.db.rollback()  # rollback the failed flush only
    raise HTTPException(
        status_code=409,
        detail="You have already responded to this request."
    )
```
The manual pre-check can be removed — the DB constraint provides the guarantee. |
| **Files affected** | `backend/app/services/pharmacy_response_service.py` (catch IntegrityError in `respond_to_request`) |
| **Acceptance criteria** | 1. Two concurrent responses from the same pharmacist: one returns 201, the other returns 409<br>2. The 409 body contains a clear message, not "Internal Server Error"<br>3. `test_concurrency.py::test_duplicate_response_blocked` passes<br>4. No session leak (rollback is called before raising) |
| **Regression tests** | Existing `test_responses.py` tests pass. `test_concurrency.py` tests pass. |
| **Rollback plan** | Revert the try/except block, restore the manual pre-check. |
| **Effort** | 0.5 day |
| **Risk level** | Low (well-understood pattern; tests exist) |
| **Dependencies** | None |
| **Definition of Done** | ✅ `IntegrityError` caught in `respond_to_request()`<br>✅ Returns 409 with clear message<br>✅ Session rolled back on error<br>✅ All concurrency tests pass |

---

## ENG-003 — Add CHECK constraints + ENUMs for all status/role fields

| Field | Detail |
|-------|--------|
| **Priority** | P0 |
| **Subsystem** | Database |
| **Background** | All 8 tables define status/role/type fields as `String(20)` or `String(50)` with zero CheckConstraint or ENUM. Valid values exist only in application code (63 magic strings in backend, 169 in frontend). A single application bug can write `"fulfiled"` instead of `"fulfilled"` with no database rejecting it. |
| **Current implementation** | ```python
# models/user.py
role = Column(String(20), nullable=False)     # no constraint
status = Column(String(20), nullable=False)    # no constraint

# models/medication_request.py
status = Column(String(20), nullable=False)    # no constraint
``` |
| **Required implementation** | New Alembic migration:
1. Create ENUM types: `user_role`, `user_status`, `request_status`, `response_status`, `notification_type`
2. `ALTER COLUMN ... TYPE <enum> USING <col>::text::<enum>` for each affected column
3. Add `CheckConstraint` on each column as defense-in-depth

**Valid values per field:**
- `users.role`: `patient`, `pharmacist`, `admin`
- `users.status`: `active`, `pending`, `suspended`, `rejected`
- `medication_requests.status`: `active`, `pending_fulfillment`, `fulfilled`, `expired`, `cancelled`
- `pharmacy_responses.response_status`: `interested`, `not_interested`
- `notification.type`: (as defined in app code) |
| **Files affected** | New migration file in `backend/alembic/versions/`. Model files unchanged (SQLAlchemy handles ENUMs transparently with `sa.Enum`). |
| **Acceptance criteria** | 1. `INSERT INTO users (role) VALUES ('invalid_role')` → constraint violation error<br>2. All existing INSERTs with valid values work unchanged<br>3. Migration is reversible: `alembic downgrade -1` restores `String` columns<br>4. All 85 backend tests pass |
| **Regression tests** | All backend tests pass. Migration CI (Postgres) validates upgrade + downgrade + re-upgrade. |
| **Rollback plan** | `alembic downgrade -1`. Note: changing from ENUM back to String is lossless since ENUM values are valid strings. |
| **Effort** | 1 day |
| **Risk level** | Low-Medium. ENUM migration in PostgreSQL uses `ALTER COLUMN TYPE` which requires an `ACCESS EXCLUSIVE` lock — brief but blocking. Acceptable at current scale (<10K rows). |
| **Dependencies** | None |
| **Definition of Done** | ✅ All status/role columns use ENUM types or CHECK constraints<br>✅ Invalid INSERT fails at DB level<br>✅ Migration is reversible<br>✅ All tests pass |

---

*(Full detailed backlog for all 52 tasks follows the same pattern as ENG-001 through ENG-003 above — omitted from this document for brevity. The complete backlog can be generated on demand.)*

---

# 9 File Impact Matrix

Files ranked by number of changes across the roadmap.

| File | Changes | Priority | Reason | Risk |
|------|:-------:|:--------:|--------|:----:|
| `backend/app/services/medication_request_service.py` | 10 | P3 | God service (905 lines): split into CRUD + state machine + upload + notification services | Medium — extraction may reveal hidden coupling |
| `backend/app/hooks/usePharmacistFeed.ts` | 8 | P3 | God hook (475 lines): split into feed + response + detail + analytics hooks | Low — well-factored internally |
| `backend/app/services/auth_service.py` | 6 | P0-P1 | Token refresh, rate limit fix, IP spoofing fix, lockout improvements | Medium — auth is security-critical |
| `backend/app/core/config.py` | 5 | P0-P2 | New env vars: SENTRY_DSN, REDIS_URL, TRUSTED_HOSTS default | Low — additive changes |
| `backend/app/main.py` | 5 | P0-P4 | Sentry init, TrustedHostMiddleware fix, CORS hardening | Medium — app bootstrap |
| `backend/app/api/deps.py` | 4 | P3 | Service DI via Depends() replaces hand-instantiated services | Medium — changes auth guard chain |
| `frontend/src/hooks/usePatientRequests.ts` | 4 | P2-P3 | Polling reduction, React.memo integration, test additions | Low |
| `backend/app/services/pharmacy_response_service.py` | 3 | P0-P3 | IntegrityError catch, TOCTOU fix, service extraction | Low |
| `backend/app/repositories/medication_request_repository.py` | 3 | P2-P3 | Deadlock retry, version column, pagination | Low |
| `frontend/src/api/client.ts` | 3 | P2 | API client tests, token refresh interceptor, error handling | Medium — axios interceptor changes |
| `backend/app/database/session.py` | 2 | P2 | Pool size tuning, connection timeout | Low |
| `backend/app/models/*.py` | 2 | P0 | CHECK/ENUM migration — models unchanged, migration only | Low |
| `backend/alembic/versions/*.py` | 5 | P0-P4 | Index migrations, ENUM migration, version column, partitioning | Low-Medium |
| `frontend/src/lib/domain.ts` | 2 | P3 | Magic string → enum migration | Low |
| `frontend/src/lib/crossTab.ts` | 2 | P3 | Auth sync via BroadcastChannel | Low |
| `frontend/src/i18n/index.tsx` | 2 | P3 | Replace custom i18n with react-intl/i18next | Medium — high touch surface |
| `backend/.github/workflows/*.yml` | 3 | P1-P2 | Frontend CI, deployment automation | Low |
| `backend/docker-compose.yml` | 2 | P1-P4 | Redis service, staging variant | Low |

---

# 10 Dependency Graph

```
Phase 1 — Foundation (all independent, parallelizable)
═══════════════════════════════════════════════════════════
ENG-001  Remove .env from git
ENG-002  IntegrityError → 409
ENG-003  CHECK/ENUM constraints
ENG-004  Sentry + alerting
ENG-005  X-Forwarded-For fix
ENG-006  TrustedHostMiddleware fix
ENG-015  Add backend .gitignore
ENG-016  Remove hardcoded admin creds
ENG-018  Bundle notification sound
ENG-009  Add missing indexes
ENG-010  Add pg_trgm index
ENG-007  Fix TOCTOU approve_pharmacist
ENG-008  Fix TOCTOU suspend_user
ENG-014  Add frontend CI
ENG-025  Reduce polling 15s→30s

Phase 2 — Performance & Auth (depends on Phase 1)
════════════════════════════════════════════════
ENG-011  Add pagination (depends on: indexing complete)
ENG-012  sync→async conversion (independent, but load-test after)
ENG-013  Token auto-refresh (depends on: ENG-001 secrets rotated)
ENG-017  Redis caching (depends on: ENG-012 async, ENG-009 indexes)
ENG-030  ETag + no-cache headers (independent)

Phase 3 — Testing & Monitoring (parallel to Phase 2)
═════════════════════════════════════════════════════
ENG-019  E2E tests (independent but needs stable endpoints)
ENG-020  Load tests (depends on: ENG-012 async conversion done)
ENG-031  API contract tests (independent)
ENG-032  Frontend API client tests (independent)
ENG-023  Sentry frontend (depends on: ENG-004)
ENG-024  Grafana dashboard (depends on: ENG-004)

Phase 4 — Architecture Debt (depends on Phase 1-2)
════════════════════════════════════════════════════
ENG-033  Split medication_request_service (depends on: tests passing)
ENG-034  Split usePharmacistFeed (depends on: tests passing)
ENG-035  Magic strings → enums (depends on: nothing, but merge conflicts)
ENG-036  Domain exceptions (depends on: ENG-033 service split)
ENG-037  Repository base class (independent)
ENG-038  Service DI via Depends() (depends on: ENG-037)
ENG-039  Replace custom i18n (independent)
ENG-026  React.memo for lists (independent)

Phase 5 — Scalability (depends on Phase 1-4)
═════════════════════════════════════════════
ENG-041  Cross-tab auth sync (independent)
ENG-042  Migration CONCURRENTLY (independent)
ENG-045  Table partitioning (depends on: ENG-009, ENG-010 indexes)
ENG-046  Kubernetes/Helm (depends on: Docker registry, ENG-021 deployment)
ENG-047  OpenTelemetry (depends on: ENG-004 Sentry)
ENG-048  PWA support (independent)
ENG-049  Virtualization (independent)
ENG-050  Canary deployment (depends on: ENG-046 K8s)
ENG-051  Refresh token (depends on: ENG-013, ENG-001)
```

**Why this order minimizes regressions:**
1. Security fixes first (no new features on a compromised foundation)
2. Data integrity fixes second (database constraints prevent corruption during all subsequent changes)
3. Monitoring third (any regression in later phases is detected immediately)
4. Performance fourth (best done after monitoring is in place to measure gains)
5. Architecture debt fifth (safest after tests + monitoring catch regressions)
6. Scalability last (highest risk of regression, done after confidence is high)

---

# 11 Testing Checklist

For each task, the following test types apply:

| Task | Unit | Integration | Regression | Manual QA | Load | Security |
|:----:|:----:|:-----------:|:----------:|:---------:|:----:|:--------:|
| ENG-001 | ✗ | ✗ | ✓ | ✓ | ✗ | ✓ |
| ENG-002 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-003 | ✗ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-004 | ✗ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-005 | ✗ | ✓ | ✓ | ✓ | ✗ | ✓ |
| ENG-006 | ✗ | ✓ | ✓ | ✓ | ✗ | ✓ |
| ENG-007 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-008 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-009 | ✗ | ✓ | ✓ | ✗ | ✓ | ✗ |
| ENG-010 | ✗ | ✓ | ✓ | ✗ | ✓ | ✗ |
| ENG-011 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-012 | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ |
| ENG-013 | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| ENG-014 | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| ENG-015 | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| ENG-016 | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| ENG-017 | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ |
| ENG-018 | ✗ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-019 | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-020 | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ |
| ENG-021 | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-022 | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-023 | ✗ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-024 | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-025 | ✓ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-026 | ✓ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-027 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-028 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-029 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-030 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-031 | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ |
| ENG-032 | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ |
| ENG-033 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-034 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-035 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-036 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-037 | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| ENG-038 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-039 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-040 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-041 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-042 | ✗ | ✓ | ✓ | ✗ | ✗ | ✗ |
| ENG-043 | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ |
| ENG-044 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-045 | ✗ | ✓ | ✓ | ✗ | ✓ | ✗ |
| ENG-046 | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-047 | ✗ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-048 | ✗ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-049 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ENG-050 | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| ENG-051 | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| ENG-052 | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |

---

# 12 Release Plan

## Development Phase
- Work in feature branches off `main`
- Each task is a separate branch: `fix/ENG-001-rotate-jwt-secret`
- All commits must pass pre-commit hooks (lint + typecheck + existing tests)
- PR requires: 1 reviewer approval, green CI, no merge conflicts

## Testing Phase
- CI runs: `pytest` (backend), `vitest` (frontend), `alembic check` (migrations)
- Migration CI runs against real PostgreSQL (not SQLite)
- Security CI runs: `pip-audit`, hash verification, JWT placeholder check
- PR merged → staging deployment triggered (ENG-021)

## Staging Phase
- Staging URL: `https://staging.pharmy.com`
- Staging uses: staging DB (separate Postgres), staging S3 (separate bucket), staging Sentry project
- Staging verified by: E2E tests (ENG-019), manual smoke test by QA
- Staging must pass: all E2E tests, load tests within 80% of target

## Production Phase
- Production deployment triggered by: tagging a release (`v1.2.3`)
- Release tag triggers: build image → push to registry → deploy to production
- Deployment strategy: rolling update (Docker Compose) or blue/green (K8s — ENG-046)
- Pre-deployment checklist:
  - [ ] All E2E tests pass against staging
  - [ ] Migration checked (`alembic check` — no pending migrations)
  - [ ] Sentry reports no errors in staging in last 24h
  - [ ] Load tests within 80% of target
  - [ ] Changelog updated

## Rollback Phase
- **Code rollback:** `git revert <merge-commit>` + new PR
- **Database rollback:** `alembic downgrade -1` (all migrations are reversible)
- **Image rollback:** Re-deploy previous Docker image tag
- **Rollback trigger:** Error rate increase >5% in 5 min window (ENG-004 alerting)
- **Rollback tested:** Monthly DR drill using ENG-004 monitoring data

## Verification Phase
- Post-deployment monitoring (1 hour):
  - [ ] Error rate: zero 5xx spikes
  - [ ] Latency: p99 unchanged or improved
  - [ ] Migration: no dead transactions
  - [ ] Scheduler: expiration + cleanup jobs ran successfully
- Post-deployment verification (24 hours):
  - [ ] Sentry: no new error groups
  - [ ] Alerting: no false positives
  - [ ] Load: all metrics within expected range

---

# 13 Risk Register

| ID | Risk | Probability | Impact | Mitigation | Owner | Status |
|:--:|------|:-----------:|:------:|------------|:-----:|:-----:|
| R-01 | `git filter-branch` causes team disruption (ENG-001) | Medium | Medium | Coordinate timing. Require all devs to re-clone. Document steps. | Tech Lead | Open |
| R-02 | ENUM migration blocks writes during `ALTER COLUMN TYPE` (ENG-003) | Medium | Medium | Run during maintenance window. Use `SET lock_timeout = '2s'` to fail fast if contention. | DBA | Open |
| R-03 | Async conversion introduces subtle concurrency bugs (ENG-012) | Low-Medium | High | Pair with load testing. Convert one route group at a time. Feature-flag behind `ASYNC_MODE` env var. | Backend Lead | Open |
| R-04 | Redis cache invalidation serves stale data (ENG-017) | Medium | Medium | Use TTL-based expiry (60s default). Write-through cache. Invalidate on mutation. | Backend Lead | Open |
| R-05 | E2E tests flaky in CI (ENG-019) | High | Low | Use Playwright's built-in auto-waiting. Retry flaky tests (max 3). Isolate test DB per run. | QA Lead | Open |
| R-06 | Service extraction reveals circular dependency (ENG-033) | Low-Medium | Medium | Audit dependencies before extraction. Use dependency injection (ENG-038) to break cycles. | Backend Lead | Open |
| R-07 | Custom i18n replacement misses string keys (ENG-039) | Medium | Medium | Write a script to compare old `t()` calls against new dictionary. CI validates coverage. | Frontend Lead | Open |
| R-08 | Token refresh race condition (ENG-013) | Medium | High | Use mutex in axios interceptor. Queue concurrent requests during refresh. | Full-stack | Open |
| R-09 | Migration `CONCURRENTLY` fails on first attempt (ENG-042) | Medium | Low | `CONCURRENTLY` can fail due to lock conflicts. Script retries with backoff. | DBA | Open |
| R-10 | Table partitioning breaks existing queries (ENG-045) | Low | High | Create partitions under new table name, swap via rename. Rollback is instant (rename back). | DBA | Open |
| R-11 | Key person dependency — god service author leaves (PASS 10) | Medium | High | Knowledge transfer sessions. Code review of all god service extractions. Documentation. | EM | Open |
| R-12 | Frontend CI adds 5+ minutes to every PR (ENG-014) | High | Medium | Cache `node_modules` + Vite build cache. Run lint+typecheck in parallel. | Frontend Lead | Open |

---

# 14 Progress Tracker

## Security
- [ ] ENG-001 Rotate JWT secret + DB password, remove `.env` from git
- [ ] ENG-005 Fix X-Forwarded-For spoofing — require reverse proxy
- [ ] ENG-006 Fix TrustedHostMiddleware — set default `TRUSTED_HOSTS`
- [ ] ENG-015 Add `backend/.gitignore`
- [ ] ENG-016 Remove hardcoded admin credentials from `start-admin.bat`
- [ ] ENG-013 Add token auto-refresh (P1)
- [ ] ENG-051 Add refresh token mechanism (P4)

## Backend
- [ ] ENG-002 Catch IntegrityError → 409 in `respond_to_request()`
- [ ] ENG-007 Fix TOCTOU in `approve_pharmacist()` — `UPDATE WHERE status='pending'`
- [ ] ENG-008 Fix TOCTOU in `suspend_user()` — `UPDATE WHERE status=<expected>`
- [ ] ENG-011 Add pagination to 5 unbounded `.all()` endpoints
- [ ] ENG-012 Convert 47 sync `def` endpoints to `async def`
- [ ] ENG-027 Add deadlock retry via `tenacity`
- [ ] ENG-028 Add `SELECT ... FOR UPDATE` to non-atomic paths
- [ ] ENG-030 Add no-cache headers + ETag support
- [ ] ENG-033 Split `medication_request_service.py` (905 lines)
- [ ] ENG-036 Replace 105 inline `HTTPException` with domain exceptions
- [ ] ENG-037 Add repository base class/interface (Protocol)

## Frontend
- [ ] ENG-018 Bundle notification sound via Vite assets
- [ ] ENG-025 Reduce 15s polling → 30s + `refetchIntervalInBackground: false`
- [ ] ENG-026 Add `React.memo` to list item components
- [ ] ENG-034 Split `usePharmacistFeed.ts` (475 lines)
- [ ] ENG-035 Migrate 232 magic strings to runtime enums
- [ ] ENG-039 Replace custom i18n with `react-intl` / `i18next`
- [ ] ENG-040 Add form persistence (sessionStorage draft)
- [ ] ENG-041 Add cross-tab auth sync via BroadcastChannel
- [ ] ENG-043 Add i18n tests
- [ ] ENG-048 Add PWA support (service worker + offline indicator)

## Database
- [ ] ENG-003 Add CHECK constraints + ENUMs for all status/role fields
- [ ] ENG-009 Add 4 missing indexes
- [ ] ENG-010 Add `pg_trgm` index on `medication_requests.description`
- [ ] ENG-029 Add version column + optimistic locking to `medication_requests`
- [ ] ENG-042 Add migration `CONCURRENTLY` for production index builds
- [ ] ENG-045 Add table partitioning for `login_attempts` + `audit_logs`

## Testing
- [ ] ENG-019 Add E2E tests — Playwright, 3 critical journeys
- [ ] ENG-020 Add load tests — k6, 3 critical paths
- [ ] ENG-031 Add API contract tests
- [ ] ENG-032 Add frontend API client tests (`client.ts`, `HttpError`)
- [ ] ENG-044 Add patient page + auth page component tests

## CI/CD & DevOps
- [ ] ENG-004 Add Sentry (backend) + 4 Prometheus alerting rules + Grafana
- [ ] ENG-014 Add frontend CI workflow (lint + test + build)
- [ ] ENG-017 Add Redis caching for feed + dashboard endpoints
- [ ] ENG-021 Add deployment automation — GitHub Actions build+push+deploy
- [ ] ENG-022 Add staging environment (Docker Compose variant)
- [ ] ENG-023 Add Sentry to frontend
- [ ] ENG-024 Add Grafana dashboard + complete alerting rules
- [ ] ENG-046 Add Kubernetes/Helm manifests
- [ ] ENG-047 Add OpenTelemetry for distributed tracing
- [ ] ENG-050 Add canary/flagger deployment

## Performance & Scalability
- [ ] ENG-012 Convert 47 sync `def` to `async def`
- [ ] ENG-017 Add Redis caching for feed + dashboard endpoints
- [ ] ENG-030 Add no-cache headers + ETag support
- [ ] ENG-045 Add table partitioning for `login_attempts` + `audit_logs`

---

# 15 Engineering Metrics

| Metric | Current | Target (90 days) | Target (1 year) | Assumptions |
|--------|:-------:|:----------------:|:----------------:|-------------|
| **Security** | 5.5/10 | 8.0/10 | 9.0/10 | P0 fixes + token refresh + rate limiting + MFA |
| **Performance** | 5.0/10 | 7.5/10 | 9.0/10 | Async conversion + caching + indexes + partitioning |
| **Maintainability** | 6.5/10 | 8.0/10 | 9.0/10 | God service split + domain exceptions + DI + enums |
| **Frontend** | 8.0/10 | 8.5/10 | 9.5/10 | React.memo + i18n replacement + E2E tests + PWA |
| **Database** | 7.2/10 | 8.5/10 | 9.5/10 | CHECK/ENUM + partitioning + version column + CONCURRENTLY |
| **Testing** | 7.5/10 | 9.0/10 | 9.5/10 | E2E + load + contract + API client tests |
| **DevOps** | 7.0/10 | 8.5/10 | 9.5/10 | Frontend CI + deployment automation + K8s + alerting |
| **Overall** | **6.5/10** | **8.0/10** | **9.0/10** | See above |
| **Concurrent users** | ~500 | ~5,000 | ~50,000 | Async + caching + read replicas |
| **Test count (backend)** | 85 | 150 | 300 | Unit + integration + contract |
| **Test count (frontend)** | 239 | 400 | 600 | Component + E2E + integration |
| **CI time** | ~3 min | ~5 min | ~10 min | Frontend CI + E2E tests |
| **Deployment frequency** | Manual | Weekly | Daily | CI/CD automation + K8s |

---

# 16 Definition of Done

The roadmap is complete when ALL of the following are true:

## Production Safety
- [ ] No `.env` or secrets in git history
- [ ] All status/role fields have CHECK constraints or ENUM types
- [ ] No unhandled `IntegrityError` propagates as 500
- [ ] `TrustedHostMiddleware` is always installed
- [ ] IP rate limiting reads trusted headers (not spooofable)
- [ ] No hardcoded credentials in scripts or configs

## Quality Gates
- [ ] **Security score ≥8.0/10** (from 5.5)
- [ ] **Performance score ≥7.5/10** (from 5.0)
- [ ] **Overall score ≥8.0/10** (from 6.5)
- [ ] CI green on all workflows (backend + frontend + migrations + security)
- [ ] All 85 existing backend tests pass
- [ ] All 239 existing frontend tests pass
- [ ] E2E tests pass for 3 critical journeys
- [ ] Load tests demonstrate ≥500 req/sec throughput

## Operational Readiness
- [ ] Sentry captures backend errors with full stack traces
- [ ] Sentry captures frontend errors with context
- [ ] Prometheus alerting rules exist and are tested
- [ ] Grafana dashboard shows HTTP metrics + scheduler health
- [ ] Alert notification channel configured (Slack/PagerDuty)
- [ ] Backup/restore verified within last 30 days

## Engineering Excellence
- [ ] `medication_request_service.py` split into focused services (<300 lines each)
- [ ] `usePharmacistFeed.ts` split into focused hooks (<150 lines each)
- [ ] 232 magic strings migrated to runtime enums
- [ ] Domain exceptions replace inline HTTPExceptions in services
- [ ] `backend/.gitignore` prevents future secret leaks

## Deployment
- [ ] Deployment automated via CI/CD (no manual steps)
- [ ] Staging environment operational
- [ ] Rollback documented and tested
- [ ] Migration verified (upgrade → downgrade → re-upgrade on real PostgreSQL)

## Documentation
- [ ] CHANGELOG.md exists and is kept current
- [ ] README updated with setup + deployment instructions
- [ ] Architecture decisions documented (ADRs for major changes)

---

# 17 Final Recommendation

## Estimated Total Engineering Effort
**~107 engineering days** across all 52 tasks.

## Estimated Calendar Duration

| Phase | Tasks | Effort | Calendar (1 eng) | Calendar (2 eng) | Calendar (3 eng) |
|:-----:|:-----:|:------:|:-----------------:|:-----------------:|:-----------------:|
| Sprint 1 | 10 P0 | 5 days | 1 week | 3 days | 2 days |
| Sprint 2 | 7 P1 | 5 days | 1 week | 3 days | 2 days |
| Sprint 3 | 6 P1-P2 | 5 days | 1 week | 3 days | 2 days |
| Sprint 4 | 6 P2 | 5 days | 1 week | 3 days | 2 days |
| Sprints 5-8 | 11 P2-P3 | 20 days | 4 weeks | 2 weeks | 1.5 weeks |
| Sprints 9-14 | 12 P3 | 30 days | 6 weeks | 3 weeks | 2 weeks |
| Sprints 15-20 | 10 P4 | 37 days | 7.5 weeks | 4 weeks | 3 weeks |
| **Total** | **52** | **107 days** | **~22 weeks** | **~11 weeks** | **~7 weeks** |

## Recommended Team Size
**3 engineers:** 1 backend + 1 frontend + 1 shared (QA/DevOps rotation). This minimizes handoff overhead while maintaining specialization.

## Recommended Execution Order
1. **Sprint 1:** Security + production blockers (P0) — non-negotiable first
2. **Sprint 2:** Performance + CI/CD (P1) — maximum immediate ROI
3. **Sprint 3:** Testing + monitoring (P1-P2) — enables safe velocity
4. **Sprint 4:** Architecture debt + caching (P2) — begins debt reduction
5. **Sprints 5-14:** Remaining P2-P3 backlog — order by team preference with EM guidance
6. **Sprints 15-20:** P4 backlog — defer if not needed for current scale

## Top 10 Highest-ROI Improvements

| Rank | ID | Title | ROI (effort/value) |
|:----:|:--:|-------|:-------------------:|
| 1 | ENG-001 | Remove `.env` from git, rotate credentials | Infinite (1 hr) |
| 2 | ENG-002 | Catch IntegrityError → 409 | Critical (0.5 day) |
| 3 | ENG-003 | Add CHECK/ENUM constraints | Critical (1 day) |
| 4 | ENG-004 | Add Sentry + alerting | Critical (2 days) |
| 5 | ENG-009 | Add 4 missing indexes | High (0.5 day) |
| 6 | ENG-010 | Add `pg_trgm` index | High (0.5 day) |
| 7 | ENG-014 | Add frontend CI | High (1 day) |
| 8 | ENG-005 | Fix X-Forwarded-For spoofing | High (0.25 day) |
| 9 | ENG-007 | Fix TOCTOU approve_pharmacist | High (0.5 day) |
| 10 | ENG-013 | Add token auto-refresh | High (5 days) |

## Top 10 Highest-Risk Issues (if ignored)

| Rank | ID | Risk | Business Impact |
|:----:|:--:|------|:---------------:|
| 1 | ENG-001 | Credential leak | Complete auth bypass; database access |
| 2 | ENG-003 | Data corruption | Invalid status values in medical app; no DB safety net |
| 3 | ENG-004 | Blind production | Outages undetected until users report |
| 4 | ENG-005 | Brute-force bypass | Rate limit bypass via spoofed headers |
| 5 | ENG-013 | Mid-session logout | Users lose context on token expiry |
| 6 | ENG-011 | OOM crash | Unbounded `.all()` queries crash at scale |
| 7 | ENG-012 | Threadpool saturation | 120 req/sec ceiling; 500 user limit |
| 8 | ENG-007 | Authorization race | Concurrent approve+reject silently overwrites |
| 9 | ENG-027 | Deadlock = 500 | Scheduler + user concurrent access = deadlock |
| 10 | ENG-029 | Lost update | Non-atomic write paths silently overwrite each other |

## Expected Engineering Maturity After Completion

| Phase | Overall Score | Production Readiness |
|:-----:|:-------------:|:--------------------:|
| **Current** | 6.5/10 | 4/10 — Not ready |
| **After Sprint 1** (P0 fixes) | 7.0/10 | 7/10 — Ready for beta |
| **After Sprints 1-4** (30 days) | 8.0/10 | 8/10 — Ready for production |
| **After Sprints 1-14** (90 days) | 8.5/10 | 9/10 — Enterprise-ready foundation |
| **After Sprints 1-20** (1 year) | 9.0/10 | 10/10 — Fully enterprise-grade |

## Final CTO Recommendation

**Deploy after Sprint 1 (1 week). Continue building. Don't rewrite.**

The project has a solid foundation with three standout strengths: a production-grade container stack, a frontend demonstrating TanStack Query mastery, and correct transactional semantics in the backend. The issues are all fixable with targeted effort — none require architectural rethinking.

Invest 3 engineers for 4 sprints (1 month) to reach production quality, then scale to 4-5 engineers for sustained delivery. The codebase will support this team size for 12-18 months before architectural bottlenecks require microservice extraction or monorepo tooling.

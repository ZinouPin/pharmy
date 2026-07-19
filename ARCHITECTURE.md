# Pharmy Architecture

> System architecture for the patient-to-pharmacy prescription marketplace.
> Last updated based on codebase analysis.

---

## High-Level Overview

Pharmy is a monorepo with two main applications:

- **Backend**: Python FastAPI (async-capable) serving a REST API
- **Frontend**: React 18 SPA with TypeScript, TanStack Query, Tailwind CSS

The backend is single-process. The frontend is a classic SPA served via nginx
that reverse-proxies `/api/*` to the backend.

---

## Project Layout

```
pharmy/
├── backend/                    # FastAPI backend
│   ├── app/
│   │   ├── main.py             # App factory, middleware stack, lifespan
│   │   ├── api/deps.py         # FastAPI dependencies (auth guards)
│   │   ├── core/               # Cross-cutting: config, security, storage, metrics, etc.
│   │   ├── database/           # SQLAlchemy engine, session factory, base
│   │   ├── middleware/         # ASGI middleware: request_logging, metrics
│   │   ├── models/             # SQLAlchemy ORM models
│   │   ├── repositories/       # Data access layer (SQL queries)
│   │   ├── routers/            # FastAPI route handlers
│   │   ├── schemas/            # Pydantic request/response schemas
│   │   ├── services/           # Business logic layer
│   │   ├── scheduler.py        # APScheduler integration
│   │   └── tasks/              # Async background tasks
│   ├── alembic/                # DB migrations
│   └── tests/                  # pytest suite
├── frontend/
│   ├── src/
│   │   ├── main.tsx            # React entry point
│   │   ├── App.tsx             # App root, provider wiring
│   │   ├── api/                # Axios HTTP client + typed API modules
│   │   ├── auth/               # Auth context, token store, session handling
│   │   ├── components/         # Shared UI components
│   │   ├── features/           # Feature-specific components
│   │   ├── hooks/              # React hooks (data fetching, side effects)
│   │   ├── i18n/               # Internationalization (French + Arabic)
│   │   ├── layouts/            # Page layouts per role
│   │   ├── lib/                # Utilities, helpers, domain constants
│   │   ├── pages/              # Page components (router targets)
│   │   ├── routes/             # React Router config + guards
│   │   ├── styles/             # Global CSS/Tailwind
│   │   ├── test/               # Test setup, mocks
│   │   ├── theme/              # Theme config (dark mode)
│   │   └── types/              # Shared TypeScript types
│   └── vitest.config.ts
├── infra/
│   ├── monitoring/             # Prometheus, Grafana, Alertmanager config
│   └── nginx/                  # Production nginx config
├── docker-compose.production.yml
├── docker-compose.monitoring.yml
└── AGENTS.md                   # AI engineering notes + invariants
```

---

## Backend Architecture

### Stack

| Component | Technology |
|---|---|
| Framework | FastAPI (Python 3.11+) |
| ORM | SQLAlchemy 2.0 (declarative) |
| DB | PostgreSQL (SQLite in test) |
| Migrations | Alembic |
| Auth | JWT (python-jose) + bcrypt |
| Cache | Redis (via redis-py) |
| Scheduler | APScheduler |
| Monitoring | Prometheus client, OpenTelemetry |
| Error tracking | Sentry |
| Background tasks | asyncio + anyio thread pool |

### Request Lifecycle

```
nginx (reverse proxy)
  → APIVersionPassthrough (rewrites /v1/X → /X)
    → HTTPMetricsMiddleware (Prometheus counters, duration)
      → RequestLoggingMiddleware (request-id, log, trace)
        → CORSMiddleware
          → TrustedHostMiddleware
            → Router (auth guard → service → repository → DB)
              → Response
```

### Middleware Stack (outermost last)

Defined in `backend/app/main.py:321-354`:

1. **TrustedHostMiddleware** — validates Host header (outermost)
2. **CORSMiddleware** — validated origins only
3. **RequestLoggingMiddleware** — request-id, access log, trace binding
4. **HTTPMetricsMiddleware** — Prometheus HTTP metrics
5. **APIVersionPassthrough** — `/v1/X` → `/X` rewrite (innermost)

### App Lifespan Sequence

Defined in `backend/app/main.py:88-251`:

**Startup**:
1. Configure structured logging
2. Configure OpenTelemetry (no-op when disabled)
3. Validate security config (JWT, CORS, DB URL, upload dir)
4. Initialise Sentry (if DSN configured)
5. Validate DB connectivity (fail fast)
6. Validate Redis connectivity (at boot in production)
7. Start background scheduler
8. Capture asyncio loop for SSE notification bus

**Shutdown**:
1. Stop scheduler (no new jobs)
2. Drain SSE clients (configurable timeout)
3. Close Redis client pool
4. Flush OpenTelemetry spans
5. Release loop reference

### Layer Architecture

```
Router (thin, in routers/)
  → Dependency (auth guards in api/deps.py)
    → Service (business logic in services/)
      → Repository (data access in repositories/)
        → SQLAlchemy ORM (models/)
```

- **Routers** are minimal: parse request, delegate to service, return response
- **Services** contain all business logic, orchestration, validation
- **Repositories** encapsulate SQL queries (never commit — flush only)
- **Models** are plain SQLAlchemy ORM mappings

### Auth Guard Chain

Defined in `backend/app/api/deps.py`:

1. `get_current_user` — decode JWT, validate token_version, check exists
2. `get_current_patient` — role = "patient"
3. `get_current_approved_pharmacist` — role = "pharmacist", status = "approved"
4. `get_current_admin` — role = "admin"
5. `require_not_under_maintenance` — blocks writes during maintenance
6. `require_patient_write` — patient + not_under_maintenance
7. `require_pharmacist_write` — approved pharmacist + not_under_maintenance

### Router Map

| Prefix | File | Auth | Description |
|---|---|---|---|
| `/auth` | `routers/auth.py` | Public | Register, login, logout-all |
| `/me/patient-profile` | `routers/profile.py` | Patient | Default wilaya preference |
| `/me/pharmacist-profile` | `routers/profile.py` | Pharmacist | Wilaya targeting set |
| `/requests` | `routers/medication_requests.py` | Mixed | CRUD, feed, confirm/undo fulfilment |
| `/responses` | `routers/pharmacy_responses.py` | Mixed | Create/cancel responses |
| `/my-requests` | `routers/my_requests.py` | Patient | Patient's own requests |
| `/notifications` | `routers/notifications.py` | Authenticated | List, stream, mark-read |
| `/admin` | `routers/admin.py` | Admin | Users, approvals, system settings, perks |
| `/dashboard` | `routers/dashboard.py` | Authenticated | Role-based dashboard stats |
| `/analytics` | `routers/analytics.py` | Pharmacist/Admin | Stats, charts |
| `/maintenance` | `routers/maintenance.py` | Secret-gated | Manual scheduler triggers |
| `/meta` | `routers/meta.py` | Public | Wilaya list, static data |
| `/health` | `main.py` (inline) | Public | Liveness + readiness probes |

### Services

| Service | Responsibility |
|---|---|
| `auth_service.py` | Registration, authentication, token management, lockout |
| `medication_request_service.py` | Create/list/search/expire requests, confirm/undo fulfilment |
| `pharmacy_response_service.py` | Create/cancel responses, privacy gating |
| `notification_service.py` | Create notification, SSE publish, fan-out |
| `admin_service.py` | Admin operations: approve, suspend, delete users, perks |
| `analytics_service.py` | Aggregated stats queries |
| `dashboard_service.py` | Role-specific dashboard counters |
| `cache_service.py` | Redis cache abstraction, auth cache, stats cache |
| `pharmacist_registration_service.py` | Multi-step pharmacist registration |
| `pharmacy_perk_service.py` | Phone + navigation perk toggle |
| `audit_log_service.py` | Structured audit trail |
| `health_service.py` | Liveness/readiness probe logic |
| `maintenance_service.py` | Manual scheduler triggers |
| `request_expiration_service.py` | Expire stale requests |
| `retention_service.py` | Purge old data (login attempts, notifications, images) |
| `upload_rate_limiter.py` | Per-IP/per-identifier upload rate limiting |

### Database Models

| Table | Purpose | Key FK Targets |
|---|---|---|
| `users` | All accounts (patient, pharmacist, admin) | — |
| `pharmacist_profiles` | Pharmacy info, proof, perks, wilaya targeting | `users.id` CASCADE |
| `medication_requests` | Patient requests for medication | `users.patient_id` CASCADE, `pharmacy_responses.id` SET NULL |
| `pharmacy_responses` | Pharmacist YES/NO responses | `medication_requests.id` CASCADE, `users.id` CASCADE |
| `notifications` | Per-user in-app notifications | `users.id` CASCADE |
| `audit_logs` | Admin action audit trail | `users.id` SET NULL |
| `login_attempts` | Brute-force tracking | `users.id` SET NULL |
| `system_settings` | Key-value app settings | `users.id` SET NULL |
| `upload_attempts` | Upload rate limiting | — |

---

## Frontend Architecture

### Stack

| Component | Technology |
|---|---|
| Framework | React 18 with TypeScript |
| Routing | react-router-dom v6 (data router) |
| Server state | TanStack Query v5 |
| Styling | Tailwind CSS |
| HTTP | Axios |
| SSE | EventSource with reconnection |
| i18n | Custom i18n system (French + Arabic) |
| Testing | Vitest + @testing-library/react |
| Build | Vite |

### Routing Structure

All routes are lazily loaded per role area. Defined in `frontend/src/routes/index.tsx`.

```
/                     → LandingPage (public)
/login                → LoginPage (public, no chrome)
/register             → RegisterPage (public, no chrome)
/register-pharmacist  → RegisterPharmacistPage (public, no chrome)

/patient/*            → PatientLayout (RoleRoute: patient)
  /dashboard          → PatientDashboardPage
  /requests           → PatientRequestsPage
  /request/new        → PatientNewRequestPage
  /request/:id        → PatientRequestDetailPage
  /notifications      → PatientNotificationsPage
  /profile            → PatientProfilePage

/pharmacist/*        → PharmacistLayout (RoleRoute: pharmacist)
  /feed               → PharmacistFeedPage (status: approved)
  /request/:id        → PharmacistRequestDetailPage (status: approved)
  /responses          → PharmacistResponsesPage (status: approved)
  /analytics          → PharmacistAnalyticsPage (status: approved)
  /profile            → PharmacistProfilePage (any status)
  /pending            → PharmacistPendingPage (status: pending)

/admin/*             → AdminLayout (RoleRoute: admin)
  /                   → AdminDashboardPage
  /approvals          → AdminApprovalsPage
  /pharmacies         → AdminPharmaciesPage
  /users              → AdminUsersPage
  /users/:id          → AdminUserDetailPage
  /audit              → AdminAuditPage
  /system             → AdminSystemPage
  /notifications      → AdminNotificationsPage
  /settings           → AdminSettingsPage
  /pharmacists/:id    → AdminPharmacistDetailPage

/maintenance          → MaintenancePage (no guard)
*                     → NotFoundPage
```

### Auth Architecture

- JWT stored in memory + `sessionStorage` (via `tokenStore.ts`)
- `AuthContext.tsx` provides current user + auth state to React tree
- `resolveCurrentUser.ts` decodes JWT, fetches `/auth/me` for fresh data
- Route guards (`RoleRoute`, `PublicRoute`) gate access by role
- `PharmacistStatusGate` gates approved-only routes within pharmacist area

### HTTP Client

- Axios instance configured in `api/client.ts`
- Request interceptor: attaches Bearer token + X-Request-ID
- Response interceptor: normalizes errors, routes 401→logout, 503→maintenance
- `_silent` flag suppresses global handlers (used by role probes)

### Data Fetching Pattern

- TanStack Query for all server state
- Query keys centralized in `api/keys.ts`
- Mutations use `useMutation` with targeted cache invalidation
- SSE notification stream via `useNotificationStream` hook
- Cross-tab invalidation via `BroadcastChannel`

### Key Data Flows

1. **Patient creates request** → upload image (with client-side PII redaction) → select wilayas → POST `/requests` → backend stores to DB + file system → SSE notification fanned out to matching pharmacists
2. **Pharmacist sees feed** → polling (15s) GET `/requests/active` → wilaya-filtered → phone visibility gated by perk
3. **Pharmacist responds** → POST `/responses/by-request/{id}` → patient gets SSE notification → response visible in patient detail
4. **Patient accepts response** → request status changes → fulfilment lifecycle begins → either party can confirm/undo fulfilment (max 2 cycles)
5. **Notifications** → SSE stream via `/notifications/stream` + REST fallback → cross-tab bus keeps all tabs in sync

---

## Infrastructure

### Production Deployment (Docker Compose)

| Service | Image | Role |
|---|---|---|
| nginx | nginx:alpine | Reverse proxy, static frontend |
| backend | Built from `backend/Dockerfile` | FastAPI app |
| db | postgres:16-alpine | PostgreSQL |
| redis | redis:7-alpine | Cache + SSE pub/sub |
| prometheus | prometheus:v2.55.1 | Metrics collection |
| alertmanager | alertmanager:v0.27.0 | Alert routing |
| grafana | grafana:11.3.0 | Dashboards |

### Monitoring Stack

- **Prometheus** scrapes backend at `/metrics` every 15s
- **Alertmanager** routes alerts via `ALERT_WEBHOOK_URL`
- **Grafana** auto-provisions datasource + dashboard
- Alert rules: latency (warn), errors (crit), DB (crit), Redis (warn), restarts (crit)

### Key Config (from `config.py`)

| Setting | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection string |
| `JWT_SECRET_KEY` | — | JWT signing key (≥32 chars) |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | — | Token TTL |
| `REDIS_URL` | "" | Redis connection (empty = disabled) |
| `CACHE_ENABLED` | True | Master cache switch |
| `METRICS_ENABLED` | True | Prometheus endpoint |
| `THREADPOOL_SIZE` | 50 | Worker thread pool |
| `ENVIRONMENT` | "development" | dev vs production |
| `SENTRY_DSN` | "" | Error monitoring |
| `MAX_ACTIVE_REQUESTS_PER_PATIENT` | 5 | Abuse prevention |
| `LOGIN_MAX_IP_FAILURES` | 10 | Brute force protection |
| `SCHEDULER_EXPIRE_INTERVAL_SECONDS` | 300 | Request expiry interval |

---

## Security Architecture

- **JWT with token version**: every user has `token_version`; JWT carries `ver` claim at issue time. On every request, `get_current_user` compares it to the DB. Bump on suspend/logout-all/password reset → all prior tokens invalidated immediately. No server-side denylist needed.
- **Phone-based auth**: phone (`0XXXXXXXXX` format) is the login key. No email in the system.
- **Privacy boundaries**:
  - Patient name NEVER exposed on pharmacist surfaces
  - Patient phone visible only when pharmacist has `phone_perk_granted`
  - Pharmacy identity (name + address) hidden on NO responses
  - Navigation perk gates Google Maps auto-open on accept
- **Rate limiting**: per-IP login attempts, per-email lockout, per-IP upload limiting for pharmacist registration
- **Input validation**: file type/MIME validation, image sanitization, bounded request sizes
- **Storage defense**: generated UUID filenames, never persist original filename, path traversal protection
- **Maintenance mode**: state-mutating endpoints gated by `require_not_under_maintenance`
- **CORS**: validated origins only, hardened method/header allowlist
- **TrustedHost**: Host header validation always enabled
- **Sentry**: PII scrubbing (strip body, filter auth headers, block expected 4xx)

---

## Testing Architecture

- **Backend**: pytest with SQLite in-memory DB (new tables per test). 3 Postgres-only tests skipped on SQLite.
- **Frontend**: Vitest + @testing-library/react. jsdom environment with polyfills (ResizeObserver, scrollIntoView).
- **CI**: GitHub Actions (`.github/workflows/`) running both backend and frontend test suites.

---

## Key Architectural Invariants

- Repositories NEVER commit — only `add`, `flush`, `update`. Services own the commit.
- `execute()` (not `commit()`) for raw SQL mutations in repositories.
- No `func.now()` server default for `created_at` on fan-out notification inserts — use `utcnow()` from Python before flush.
- SQLite FK enforcement via `PRAGMA foreign_keys=ON` on EVERY connection (listener on `Engine` class).
- Metrics instrumentation never breaks business logic (try/except around every `.inc()` call).
- SSE connections limited per-user (`MAX_SSE_CONNECTIONS_PER_USER`, default 5).
- Image upload uses dedicated `/api/media` endpoint for blob fetches with `timeout: 0`.
- `/notifications` endpoint returns 200 with fresh array on every call (no ETag/304).
- `/requests/active` and `/requests/search` also skip ETag/304 (response varies per-pharmacist due to phone perk).

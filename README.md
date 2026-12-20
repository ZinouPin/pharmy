<p align="center">
  <img src="frontend/public/logo_sm.webp" width="110" alt="Pharmy logo" />
</p>

<h1 align="center">Pharmy</h1>

<p align="center">
  <strong>Patient-to-pharmacy prescription marketplace — built for Algeria's 69 wilayas.</strong><br/>
  Post a prescription or a medication photo, get answers from verified pharmacists nearby, anonymously and in minutes.
</p>

<p align="center">
  <img src="frontend/public/bg-pharmy.webp" alt="Pharmy — pharmacies connected to patients" width="100%" />
</p>

---

## What is Pharmy?

Pharmy connects **patients** who need a medicine with **verified pharmacists** who may have it in stock — without exposing either party's identity.

- A **patient** creates a request (a photo of a prescription, or a photo of a medication product) and picks the wilayas to target.
- **Approved pharmacists** whose targeting set intersects those wilayas see the request in their feed and reply **YES** or **NO**.
- The patient picks the **YES** response that suits them, accepts it, and the request enters the fulfilment flow.
- Pharmacists are approved by an admin before they can respond; patient identity is never shown to pharmacists, and pharmacy identity is revealed to the patient **only** on a YES response.

There are three roles, each with its own workspace: **patient**, **pharmacist**, and **admin**.

---

## Gallery

<p align="center">
  <img src="frontend/public/login.webp" alt="Patient side" width="46%" />
  &nbsp;&nbsp;
  <img src="frontend/public/loginpharm.webp" alt="Pharmacist side" width="46%" />
</p>

<p align="center">
  <em>Left: patient uploads a prescription from their phone. Right: a verified pharmacist responds.</em>
</p>

<p align="center">
  <img src="frontend/public/howitwork.webp" alt="How Pharmy works: post, respond, accept and fulfil" width="100%" />
</p>

---

## Features

### For patients

- **Phone-based accounts** (`0XXXXXXXXX`) with JWT sessions and a 15-minute access token.
- **Two request types**:
  - **Prescription** — upload a photo. OCR runs **in the browser** (self-hosted Tesseract) to detect and black-out personal info before anything is uploaded. If nothing is auto-detected, the patient draws the redaction boxes manually and the request goes through an admin review queue first. The original unredacted image is never uploaded.
  - **Medication** — upload a photo of an actual product (box, bottle, blister pack). It is validated server-side by an AI provider before being published.
- **Wilaya targeting** — pick one or more of Algeria's 69 wilayas; only pharmacists covering those wilayas are notified.
- **Chifa badge**, prescription mode (full prescription vs. specified medication), optional description.
- **Response list** — see YES responses with pharmacy name/address; NO responses stay anonymous ("a pharmacy responded — they don't have this medication").
- **Accept a response**, then **confirm or undo fulfilment** (either party can do both, with a safety cap of 2 confirmation cycles).
- **Notifications** — in-app bell, real-time SSE toasts + sound, desktop notification while the tab is open, and background Web Push / native mobile push when the app is closed.
- **Open Services directory** — find open pharmacies (with live presence) and admin-curated doctors, dentists and clinics, with weekly hours, closures, distance sorting and Google Maps directions.
- **PWA install prompt** (Android native install, iOS "Add to Home Screen" instructions).
- **English, French and Arabic** (RTL-aware) with light/dark theme.

### For pharmacists

- **Registration + admin approval** workflow; pending pharmacists land on a waiting page.
- **Targeting set** (multiple wilayas) and **pharmacy address** editable from the profile; the request feed is filtered to matching wilayas.
- **Feed** with search, status/date filters, request-type tabs, Chifa badge and prescription mode.
- **Respond YES / NO** to requests; track your response history and cancel a response if needed.
- **Privacy-safe by design** — patient name is never sent to pharmacist surfaces; patient phone is visible only if an admin grants the **phone perk** for that pharmacy; navigation auto-open is controlled by the separate **navigation perk**.
- **Analytics** — personal stats and charts.
- **Medication Exchange board** — pharmacists post surplus/needed medications (multiple lines, quantities, prices, lot numbers, expiry dates, notes) and receive offers from other pharmacies.
- **Presence heartbeat** — an explicit heartbeat marks the pharmacy as open in the Open Services directory; it fails closed when the app is closed.

### For admins

- **Dashboard** with platform counters.
- **Pharmacist approvals** queue with proof-document review.
- **Pharmacies** management: grant/revoke phone and navigation perks, set/clear GPS coordinates on an interactive map (visible address vs. admin-only GPS are kept strictly separate).
- **Users** management with delete-impact preflight; deleting a user cascades their requests, responses, profile and notifications and removes their uploaded files.
- **Manual review queue** — lock-based moderation for manually redacted prescriptions, including the ability to re-redact the image in-place before approving or rejecting.
- **Compliance review queue** — AI screening for suspicious prescription indicators (yellow prescription, address, serial/order numbers, sex, patient name). A confirmed mandatory indicator (e.g. a visible patient name) forces a human review even when the indicator count threshold isn't met.
- **Operations & analytics** — KPI dashboard, daily creation trend chart, top-pharmacies leaderboard, live SSE operations feed, every-request table with search and filters, and a per-request detail page with image, AI report, timeline and responses.
- **Audit log** of every sensitive action, **photo moderation** and stale-upload cleanup.
- **Open Services** management — CRUD for directories, weekly schedule editor and date exceptions/closures.
- **System health** page (database, migrations, Redis, scheduler, liveness) and **platform settings** including maintenance mode.

---

## How it works

```mermaid
sequenceDiagram
    actor P as Patient
    participant API as FastAPI backend
    participant AI as AI providers (optional)
    participant DB as PostgreSQL
    participant PH as Verified pharmacists (matching wilayas)

    P->>API: 1. Create request (photo + wilaya codes)
    Note over P: Prescription: OCR redaction happens in-browser first
    API->>AI: Medication photo check / compliance scan
    API->>DB: Store request
    API-->>PH: 2. SSE + push notification (wilaya-filtered)
    PH->>API: 3. Respond YES or NO
    API->>DB: Store response
    API-->>P: Notify patient (SSE + push)
    P->>API: 4. Accept a YES response
    P->>API: 5. Confirm fulfilment (or undo)
    PH->>API: Or pharmacist confirms / undoes
    API-->>PH: Notify fulfilment status
```

1. **Create** — the patient uploads a photo and selects wilayas. Prescription images are redacted client-side; medication images are validated by the AI provider. Requests stay live for 24 hours (extendable once).
2. **Fan-out** — matching approved pharmacists are notified in real time and can reply YES or NO.
3. **Respond** — each pharmacist can answer once per request. YES responses reveal the pharmacy's name and address to the patient; NO responses remain anonymous.
4. **Accept** — the patient accepts one YES response; the request becomes `pending_fulfillment`.
5. **Fulfil** — either party can confirm fulfilment (`fulfilled`) and either party can undo it (`active`). The cycle counter is capped so a request cannot be confirmed more than twice.
6. **Expire** — an in-process APScheduler job expires stale requests, compliance reviews and manual reviews; a retention job purges old records and orphaned files.

---

## Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend · React 18 SPA (Vite + TypeScript)"]
        UI["Patient / Pharmacist / Admin UI<br/>TanStack Query · React Router · Tailwind"]
        SW["Service worker · PWA · Web Push"]
    end

    subgraph Edge["Infra"]
        NGX["nginx reverse proxy<br/>(TLS, CSP, gzip, /api → backend)"]
    end

    subgraph Server["Backend · FastAPI (Python 3.11+)"]
        MW["Middleware: TrustedHost · CORS · Request logging · Metrics · /v1 passthrough"]
        RT["Routers (thin)"]
        SV["Services (business logic)"]
        RP["Repositories (SQL, flush-only)"]
        MD["SQLAlchemy 2.0 models"]
        SCH["APScheduler jobs<br/>(expiry · retention · reviews)"]
    end

    subgraph Data["Data & Observability"]
        PG[("PostgreSQL 16")]
        RD[("Redis (optional cache)")]
        MON["Prometheus · Grafana · Alertmanager"]
        SENT["Sentry (optional)"]
    end

    UI --> NGX --> MW --> RT --> SV --> RP --> MD --> PG
    SV --> RD
    SW --> NGX
    SV --> MON
    SV --> SENT
    SCH --> SV
```

| Layer | Stack |
|---|---|
| **Backend** | FastAPI 0.140, Python 3.11+, SQLAlchemy 2.0, Alembic, PostgreSQL 16 (SQLite in tests), psycopg 3, Pydantic 2, APScheduler, pyjwt + bcrypt, Redis (optional), prometheus-client, Sentry (optional), httpx, Pillow / piexif / pillow-heif |
| **Frontend** | React 18, TypeScript 5.7, Vite 6, TanStack Query 5, React Router 6, Tailwind CSS 3, Radix UI, Axios, Tesseract.js 5 (OCR), Recharts, Leaflet, Zod, react-hook-form, Capacitor 7 (Android shell) |
| **Realtime** | Server-Sent Events (`/notifications/stream`), Web Push (VAPID, RFC 8292 + aes128gcm), Android FCM native push |
| **Infra** | Docker Compose (production + monitoring), nginx, PostgreSQL, Redis, Prometheus, Alertmanager, Grafana, certbot scripts, backup/restore scripts |

### Backend request flow

```
nginx → TrustedHost → CORS → RequestLogging → HTTPMetrics → APIVersionPassthrough
     → Router (auth guard) → Service → Repository → SQLAlchemy → PostgreSQL
```

- **Routers** only parse input and delegate.
- **Services** own the transaction; repositories never call `commit()`.
- **Auth guards** are composable dependencies in `backend/app/api/deps.py`: `get_current_user`, `get_current_patient`, `get_current_approved_pharmacist`, `get_current_admin`, `require_patient_write`, `require_pharmacist_write`, `require_not_under_maintenance`.
- **AI providers** (`ollama`, `gemini`, `openrouter`, `nvidia`) are configured purely through environment variables; an empty provider disables the feature gracefully. Numbered API keys (`AI_API_KEY_1..N`) are rotated round-robin per request.

### Frontend highlights

- Role-based layouts and lazy-loaded routes; each admin page is its own chunk.
- TanStack Query with centralized keys and **targeted cache invalidation** driven by SSE events and a cross-tab `BroadcastChannel` bus.
- SSE auto-reconnect with exponential backoff and a "while you were away" gap notification.
- Media blobs are fetched with an unlimited timeout (phone-camera photos on slow links).
- PWA manifest, icons and service worker; install prompt for Android and iOS.
- Tesseract workers, WASM core, language data and fonts are all **self-hosted** under `frontend/public/` so the strict production CSP needs no CDN.

---

## Project structure

```
pharmy/
├── backend/
│   ├── app/
│   │   ├── api/            # Auth dependencies
│   │   ├── core/           # Config, security, storage, AI providers, metrics, webpush
│   │   ├── database/       # Engine, session, FK enforcement
│   │   ├── middleware/     # Request logging, Prometheus metrics
│   │   ├── models/         # SQLAlchemy ORM models
│   │   ├── repositories/   # Data access (flush-only)
│   │   ├── routers/        # FastAPI endpoints
│   │   ├── schemas/        # Pydantic request/response models
│   │   ├── services/       # Business logic
│   │   ├── scheduler.py    # APScheduler jobs
│   │   └── main.py         # App factory, lifespan, middleware stack
│   ├── alembic/versions/   # Database migrations
│   ├── scripts/            # create_admin, migrate, backup/restore, VAPID keys
│   └── tests/              # pytest suite (SQLite in-memory)
├── frontend/
│   ├── public/             # Static assets: PWA icons, Tesseract, fonts, artwork
│   ├── src/
│   │   ├── api/            # Axios client + typed API modules
│   │   ├── auth/           # Auth context, token store, guards
│   │   ├── components/     # Shared UI (ui/, layout/, feedback/, …)
│   │   ├── features/       # Feature-specific components (requests, exchange, settings, …)
│   │   ├── hooks/          # Data fetching, SSE, redaction, notifications
│   │   ├── i18n/           # en / fr / ar dictionaries
│   │   ├── layouts/        # Role layouts and shell
│   │   ├── lib/            # Domain helpers, validation, redaction, maps
│   │   ├── pages/          # Route components by role
│   │   ├── routes/         # React Router config + guards
│   │   └── types/          # Shared TypeScript types
│   ├── android/            # Capacitor Android shell (optional)
│   └── native/             # Windows toast shell assets
├── infra/
│   ├── nginx/              # Production nginx + security headers
│   ├── monitoring/         # Prometheus, Alertmanager, Grafana dashboards
│   ├── postgres/           # postgresql.conf + initdb
│   ├── redis/              # redis.conf
│   ├── backup/             # Backup container
│   ├── benchmarks/         # Benchmark scripts
│   └── scripts/            # init-secrets, certbot hooks, backup, hardening
├── k6/                     # Load-test scripts
├── .github/workflows/      # CI: backend, frontend, deploy, restore verification
├── docker-compose.production.yml
├── docker-compose.monitoring.yml
├── ARCHITECTURE.md         # System map
├── BUSINESS_RULES.md       # Canonical business rules
└── AGENTS.md               # Engineering notes & invariants
```

---

## Security & privacy

- **No emails** — phone number is the unique login key, validated as `0XXXXXXXXX`.
- **JWT with per-user `token_version`** — suspending a user, logging out everywhere or a password reset bumps the version and invalidates every existing token immediately.
- **Privacy boundaries enforced at read time**:
  - Patient name is absent from every pharmacist DTO.
  - Patient phone is included only when the pharmacy has the phone perk.
  - Pharmacy name/address are hidden on NO responses.
  - Open Services patient DTOs never leak GPS coordinates or internal IDs.
- **Image safety** — extension + magic-byte validation, EXIF strip (GPS included), UUID filenames, path-traversal protection, generated files only; uploaded files are deleted when a request is rejected or expired.
- **AI content never leaks** — compliance reports store only `{detected, confidence}` per indicator, never the extracted text.
- **Abuse protection** — login attempt tracking per IP and identifier, upload rate limiting, upload concurrency caps, `MAX_ACTIVE_REQUESTS_PER_PATIENT`.
- **Maintenance mode** — one admin switch blocks state-mutating endpoints and logins while allowing health checks.
- **Hardened production surface** — strict CSP, TrustedHost, CORS allowlist, HSTS, Docker secrets files, non-root containers and read-only root filesystems.
- **Auditability** — every admin action, approve/reject, perk toggle, redaction and deletion writes an audit row.

---

## Getting started (local development)

### Prerequisites

- **Python 3.11+** (CI uses 3.12)
- **Node.js 22+** and npm
- **PostgreSQL 16** (or use `backend/docker-compose.yml` for a ready local stack)
- Optional: Redis, Docker & Docker Compose

### 1. Backend

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate

pip install -r requirements.txt          # runtime deps (for tests also: pip install -r requirements-dev.txt)

cp .env.example .env
# edit .env:
#   DATABASE_URL=postgresql+psycopg://user:pass@localhost:5432/pharmy
#   JWT_SECRET_KEY=<generate with: python -c "import secrets; print(secrets.token_urlsafe(48))">

python scripts/migrate.py                # applies Alembic migrations (advisory-locked)
python -m scripts.create_admin --phone 0990000999 --password <your-password> --name "Platform Admin"

python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

- API docs: `http://localhost:8000/docs`
- Health: `http://localhost:8000/health/live`, `http://localhost:8000/health/ready`

> On Windows, run uvicorn without `--reload` to avoid a known reloader crash (see `AGENTS.md`).

### 2. Frontend

```bash
cd frontend
npm install
cp .env.example .env                     # VITE_API_URL=/api is proxied to :8000 by Vite in dev
npm run dev                              # http://localhost:3000
```

Run the full stack with Docker instead:

```bash
# backend API + PostgreSQL + Redis + nginx
cd backend
cp .env.example .env
docker compose up -d --build
```

### 3. Tests & checks

```bash
# backend
cd backend && python -m pytest tests/ -v

# frontend
cd frontend
npm test                 # vitest run
npm run typecheck        # tsc -b --noEmit
npm run lint
npm run build
```

### 4. Production deployment

Production uses Docker Compose with secrets files, nginx TLS, PostgreSQL, Redis and the optional monitoring stack:

```bash
cp .env.production.example .env.production
cp .env.secrets.example .env.secrets
./infra/scripts/init-secrets.sh
# edit .env.production / .env.secrets with real values, then:
docker compose -f docker-compose.production.yml --env-file .env.production up -d --build
# optional monitoring (Prometheus, Alertmanager, Grafana):
docker compose -f docker-compose.monitoring.yml up -d
```

Environment files are documented inline — every variable (JWT, database, Redis, AI providers, VAPID Web Push keys, FCM credentials, compliance thresholds, scheduler intervals) has a comment in `.env.example`.

---

## Optional integrations

All of these are **off by default** and degrade gracefully when unconfigured:

| Feature | Variables | Notes |
|---|---|---|
| Medication photo AI validation | `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_API_KEY_1..N` | `ollama`, `gemini`, `openrouter`, `nvidia`. Empty provider skips validation. |
| Prescription compliance AI | `COMPLIANCE_AI_PROVIDER`, `COMPLIANCE_AI_API_KEY`, `COMPLIANCE_INDICATORS`, `COMPLIANCE_MANDATORY_INDICATORS`, `COMPLIANCE_MIN_INDICATORS`, `COMPLIANCE_MIN_CONFIDENCE` | Flags suspicious prescriptions for admin review. |
| Web Push background notifications | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Generate with `python scripts/generate_vapid_keys.py`. |
| Native Android push | `FCM_CREDENTIALS_FILE` | Capacitor shell in `frontend/android/`; needs a Firebase service-account JSON. |
| Redis cache | `REDIS_URL`, `CACHE_ENABLED`, `CACHE_DEFAULT_TTL` | Empty `REDIS_URL` disables caching. |
| Error tracking | `SENTRY_DSN` (backend), `VITE_SENTRY_DSN` (frontend) | Empty disables Sentry. |
| Monitoring | `METRICS_ENABLED` | Prometheus metrics at `/metrics`; Grafana dashboards in `infra/monitoring/`. |

---

## Documentation

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — system architecture, layers, routes, data flows, infrastructure.
- [`BUSINESS_RULES.md`](BUSINESS_RULES.md) — canonical product and business rules.
- [`AGENTS.md`](AGENTS.md) — detailed engineering notes, invariants and feature history.

---

<p align="center">
  <img src="frontend/public/feed-illustration.png" alt="Pharmy" width="120" />
</p>

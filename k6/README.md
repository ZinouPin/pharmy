# Pharmy — k6 load testing (Phase F8.5 Part 13)

Three load profiles cover the steady-state traffic the app sees in
production:

| Script              | Profile                                | Default ramp  |
|---------------------|----------------------------------------|---------------|
| `patient-flow.js`   | Register → login → create request → list my requests | 100 → 10 000 VU (6 stages incl. 2500) |
| `pharmacist-flow.js`| Login → poll active feed → accept request | 100 → 10 000 VU (6 stages incl. 2500) |
| `sse-flow.js`       | Long-lived SSE notification connection | 200 → 2 000 VU |

The targets are configurable; the defaults are the production SLO
targets (see "Expected hardware" below).

## Quick start

```bash
# 1. Install k6
brew install k6           # macOS
sudo apt install k6       # Debian / Ubuntu
choco install k6          # Windows

# 2. Point at a stack
export BASE_URL=https://staging.pharmy.example.com
export TEST_PHONE_PREFIX=09910

# 3. Run a single script
k6 run k6/patient-flow.js

# 4. Run with a smaller target (smoke test)
STAGE_TARGETS=50 k6 run --duration 30s k6/patient-flow.js
```

HTML reports:

```bash
k6 run --out json=results.json k6/patient-flow.js
k6 report results.json --out results.html
```

## Test data isolation

Every VU generates a fresh phone number in the form
`${TEST_PHONE_PREFIX}<roleTag><NNN>`. With the defaults:

* patients:  `099001001` … `099001999` (and beyond, as counter wraps)
* pharmacists: `099002001` … `099002999`
* admins:   `099009001` … `099009999`

The `TEST_PHONE_PREFIX` is your sandbox ID — change it per environment
so staging vs CI runs never collide.

The patient flow auto-registers its own test users. The pharmacist
flow cannot (registration requires a proof document + admin approval)
and must use a pre-seeded set of approved pharmacists with phones in
the `${TEST_PHONE_PREFIX}2NNN` range.

To seed pharmacists once:

```bash
psql $DATABASE_URL -c "
INSERT INTO users (id, name, phone, password_hash, role, status, created_at, token_version)
SELECT gen_random_uuid(),
       'LT-Pharmacist-' || i,
       '09910' || '2' || lpad(i::text, 3, '0'),
       crypt('LoadTest1!', gen_salt('bf')),
       'pharmacist', 'approved', now(), 0
FROM generate_series(1, 2000) i;"
```

## Expected hardware

The following tier targets are validated against `docker-compose.production.yml`
resource limits from Phase F8.5 Part 3 (postgres 2 vCPU / 2 GB, redis 0.5
vCPU / 320 MB, backend 2 vCPU / 1 GB, pids 500).

| Concurrent VU | VPS shape           | Notes                                   |
|---------------:|---------------------|-----------------------------------------|
|           100  | 2 vCPU / 4 GB       | Comfortable on the smallest tier        |
|           500  | 2 vCPU / 4 GB       | Backend saturates; consider 4 vCPU      |
|         1 000  | 4 vCPU / 8 GB       | Postgres connection pool becomes limiter|
|         5 000  | 8 vCPU / 16 GB      | Backend worker pool = 50 is the hard cap|
|        10 000  | 8 vCPU / 16 GB + scale out | Single-host is the limit; add 2nd backend |

**Hard ceilings on a single host:**

* `backend.pids_limit: 500` — each UU + each connection occupies a thread
* `backend.ulimits.nofile: 65536` — SSE + DB pool
* `postgres.max_connections` (in `infra/postgres/postgresql.conf`) — 200

To exceed 10 000 concurrent VU on a single host, raise `pids_limit` and
`ulimits.nofile` AND add a second backend container behind the same nginx
(load balancer). The compose file does NOT include that topology; see
the "future work" section of `PHASE_F8_5_REPORT.md`.

## SLO targets (and the rationale)

| Endpoint | p(95) | p(99) | Error rate |
|----------|------:|------:|-----------:|
| `POST /auth/login`         |  400ms |  800ms |   < 1% |
| `POST /auth/register`      |  600ms | 1200ms |   < 1% |
| `POST /requests`           |  600ms | 1500ms |   < 1% |
| `GET  /requests/active`    |  300ms |  600ms |   < 1% |
| `GET  /me/requests`        |  300ms |  600ms |   < 1% |
| `GET  /notifications/stream` (first byte) | 3000ms | 5000ms | < 0.5% |

These are encoded as the `thresholds` block in each script. A run that
fails a threshold is a deployment-blocking regression; the SLO is a
contract, not a goal.

## Not covered by these scripts (and why)

* **Image uploads.** Multipart uploads dominate disk + bandwidth and are
  not representative of the steady-state "did anything change" polling
  pattern. The image pipeline is load-tested separately by uploading a
  full set of fixtures at the start of a long run.
* **Admin endpoints.** Single-user flows; load is negligible and the
  routes are explicitly gated by admin role.
* **The notification bus itself.** Verified by the SSE script: if SSE
  delivers events under load, the bus is healthy.

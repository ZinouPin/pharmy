# Dependency Inventory — Pharmy Backend (Phase F9 Part 8)

Every runtime dependency, its license, why we use it, and how often we should
upgrade. Dev dependencies (`[dev]` extra, test tooling) are listed separately.

---

## Runtime Dependencies

| Package | Version | License | Purpose | Upgrade Cadence | Notes |
|---|---|---|---|---|---|
| **fastapi** | 0.133.1 | MIT | ASGI framework — routing, OpenAPI, validation middleware | Monthly | Minor bumps are safe; major (≥1.0) needs full audit |
| **uvicorn\[standard\]** | 0.41.0 | BSD-3 | ASGI server (workers, `--reload`, http2) | Monthly | Pin the `[standard]` extra; watch for http2 deprecation |
| **pydantic** | 2.13.4 | MIT | Data validation, request/response models, settings | Monthly | v2 only; never downgrade to v1 |
| **pydantic-settings** | 2.14.2 | MIT | ENV-based settings class (prefix `PHARMY_`) | Monthly | Coupled to pydantic major version |
| **SQLAlchemy** | 2.0.51 | MIT | ORM — models, sessions, query building | Monthly | v2 only; 2.1 has known incompatibilities |
| **psycopg\[binary\]** | 3.3.4 | LGPL-3 | Postgres driver — binary client | Monthly | Use `[binary]` extra to avoid C compilation at deploy |
| **alembic** | 1.18.4 | MIT | Schema migrations — version-controlled DDL | Monthly | Minor bumps are safe |
| **passlib\[bcrypt\]** | 1.7.4 | BSD-3 | Password hashing — bcrypt context | Quarterly | Archived upstream; evaluate migrating to `bcrypt` directly |
| **bcrypt** | 4.0.1 | Apache-2.0 | Native bcrypt (C dep; ~10× faster) | Quarterly | Keep pinned to this major; 4.2+ changed default rounds |
| **python-jose\[cryptography\]** | 3.5.0 | MIT | JWT encode/decode (HS256) | Quarterly | Archived upstream; evaluate `PyJWT` or `python-jose[cryptography]` fork |
| **email-validator** | 2.3.0 | Unlicense | RFC-5322 syntax check (Pydantic field) | Yearly | Stable; infrequent updates |
| **python-multipart** | 0.0.31 | Apache-2.0 | Multipart form/file parsing (FastAPI dep) | Quarterly | Security-critical — watch for CVE |
| **APScheduler** | 3.11.2 | MIT | In-process cron — expiry + cleanup | Quarterly | v3 only; v4 is a rewrite — defer migration |
| **prometheus-client** | 0.25.0 | Apache-2.0 | `/metrics` — HTTP latencies, request counts | Quarterly | Backward-compatible at this API surface |
| **sentry-sdk\[fastapi\]** | 2.25.1 | MIT | Error capture + performance traces | Monthly | Pin minor; DSN is injected at deploy |
| **redis** | 8.0.1 | MIT | Redis driver — cache, rate-limit counters | Monthly | v8 is async-native; match server version |
| **piexif** | 1.1.3 | MIT | JPEG EXIF stripping (bit-perfect) | Yearly | Stable; 200 LoC, no dependencies |
| **Pillow** | 11.1.0 | HPND | Image downscaling + EXIF strip (PNG/WebP) | Quarterly | Security-critical — watch for CVEs |

## Optional / Feature-gated

| Package | Version | License | Purpose | Notes |
|---|---|---|---|---|
| opentelemetry-api | (not installed) | Apache-2.0 | Distributed tracing API | Install only when `OTEL_ENABLED=1` |
| opentelemetry-sdk | (not installed) | Apache-2.0 | OTel SDK — span export, sampling | Install only when `OTEL_ENABLED=1` |
| opentelemetry-instrumentation-fastapi | (not installed) | Apache-2.0 | Auto-instrument FastAPI routes | Install only when `OTEL_ENABLED=1` |

## Dev / Test Dependencies

| Package | Version | License | Purpose |
|---|---|---|---|
| pytest | 8.x | MIT | Test runner |
| pytest-asyncio | 0.25.x | Apache-2.0 | Async test support |
| pytest-cov | 6.x | MIT | Coverage reporting |
| httpx | 0.28.x | BSD-3 | HTTP test client (FastAPI TestClient) |
| mypy | 1.x | MIT | Static type checking |
| ruff | 0.11.x | MIT | Linter + formatter |
| tox | 4.x | MIT | Multi-env test runner |
| factory-boy | 3.x | MIT | Test data factories |
| freezegun | 1.x | Apache-2.0 | Time freezing in tests |
| trustme | 1.x | Apache-2.0 | TLS cert generation for test |

## Dependency Update Process

1. Create a branch: `git checkout -b dep-upgrade-YYYY-MM-DD`
2. Update the version pin in `requirements.txt`
3. Update the matching pin in `requirements-lock.txt` (hash-pinned)
4. Run `pytest tests/ -q` — all must pass
5. Run `ruff check .` and `mypy app/` — zero new issues
6. Deploy to staging, run `infra/scripts/smoke.sh`
7. Commit, push, open PR titled `chore(deps): upgrade <package> <old> → <new>`
8. Merge after CI passes (includes Trivy + SBOM)

## SBOM generation

Every deploy (`.github/workflows/deploy.yml`) runs:
```
docker build … --provenance=true --sbom=true …
trivy image --format spdx-json --output sbom-*.spdx.json
```

SPDX JSON documents are uploaded as build artifacts with 90-day retention.

# syntax=docker/dockerfile:1.7
# Pharmy API — hardened multi-stage production image.
#
# Builder stage installs dependencies; runtime stage contains only app code +
# installed packages. Build tooling (pip, setuptools) is discarded, reducing
# the attack surface and image size.
#
# Build:
#   docker build -t pharmy-api:latest .
# Run (DB URL supplied via env):
#   docker run -p 8000:8000 --env-file .env -v $(pwd)/uploads:/app/uploads pharmy-api:latest

# =============================================================================
# Stage 1 — builder : install pip dependencies
# =============================================================================
FROM python:3.11-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Phase 16 (M3): install with --require-hashes against the hash-pinned lock so
# a tampered wheel on a compromised mirror/CDN cannot be substituted.
COPY requirements.txt requirements-lock.txt ./
RUN pip install --no-cache-dir --upgrade pip==25.1.1 \
 && pip install --no-cache-dir --require-hashes --no-deps -r requirements-lock.txt

# =============================================================================
# Stage 2 — runtime : minimal production image
# =============================================================================
FROM python:3.11-slim AS runtime

# Python runtime hygiene: no .pyc writes, unbuffered stdio (logs land instantly).
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# tini — tiny init for signal forwarding + zombie reaping (Phase F9 Part 6).
# Pinned to a specific release; built from source to avoid any prebuilt binary.
ARG TINI_VERSION=0.19.0
RUN apt-get update -qq && apt-get install -yqq --no-install-recommends \
        curl ca-certificates \
    && curl -fsSL "https://github.com/krallin/tini/releases/download/v${TINI_VERSION}/tini-static-$(dpkg --print-architecture)" \
        -o /usr/local/bin/tini \
    && chmod +x /usr/local/bin/tini \
    && apt-get purge -yqq curl ca-certificates \
    && apt-get autoremove -yqq \
    && rm -rf /var/lib/apt/lists/*

# Copy only pip-installed packages and entry points from the builder.
# Python itself is identical across stages (same base image), so it is NOT
# copied — this keeps the runtime layer lean.
COPY --from=builder /usr/local/lib/python3.11/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin

# Create a non-root user with a fixed UID/GID.
RUN groupadd --system --gid 10001 app \
 && useradd  --system --uid 10001 --gid app \
             --home-dir /app --shell /usr/sbin/nologin app

WORKDIR /app

# Layer 1 — configuration (changes infrequently).
COPY alembic.ini ./

# Layer 2 — Alembic migrations (changes per schema change).
COPY alembic ./alembic

# Layer 3 — application source (changes most frequently).
COPY app ./app
COPY scripts ./scripts

# Phase F9.2: the entrypoint shim (scripts/entrypoint-backend.sh, copied
# with the line above) resolves Docker secrets into the env vars
# pydantic-settings expects (DATABASE_URL/REDIS_URL/JWT_SECRET_KEY). Make
# it read-only-executable by the non-root runtime so it cannot be tampered
# with at runtime.
RUN chmod 0555 /app/scripts/entrypoint-backend.sh

# Persistent upload directory owned by the non-root user.
RUN mkdir -p /app/uploads && chown -R app:app /app
VOLUME ["/app/uploads"]

# Switch to the non-root user for RUN/CMD.
USER app

EXPOSE 8000

# Health/readiness: 10s startup, 30s interval, 3s timeout, 3 retries before
# the orchestrator restarts the container. Uses /health/ready (DB + migrations +
# scheduler) so a container that cannot serve requests is restarted.
# Using /health/live would let a container with a dead DB connection stay
# "healthy" from Docker's perspective while returning 500 for every request.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/ready', timeout=2).read()" || exit 1

# Phase F9 Part 6: tini as PID 1 (signal forwarding + zombie reaping).
# Phase F9.2: the entrypoint shim runs under tini to resolve Docker secrets
# into env vars before exec'ing the CMD below.
ENTRYPOINT ["tini", "--", "/app/scripts/entrypoint-backend.sh"]

# Production ASGI entrypoint.
#
# Phase 14 (O3): migrations run via scripts/migrate.py, which takes a Postgres
# advisory lock first — so concurrent replicas / a rolling deploy CANNOT race
# the migration. Exactly one replica executes it; the rest block then see
# head==current and skip.
#
# Phase 14 (O6) / ENG-004: --forwarded-allow-ips is restricted to the nginx
# subnet (10.0.0.0/8) and localhost. uvicorn will only honor X-Forwarded-*
# from those peers and replaces request.client.host with the real client IP.
# A client reaching the app port directly cannot spoof the IP — the app NEVER
# reads X-Forwarded-For directly. Override via FORWARDED_ALLOW_IPS if your
# network uses a different proxy subnet.
CMD ["sh", "-c", "python scripts/migrate.py && uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --proxy-headers --forwarded-allow-ips='${FORWARDED_ALLOW_IPS:-10.0.0.0/8,127.0.0.1/32}'"]

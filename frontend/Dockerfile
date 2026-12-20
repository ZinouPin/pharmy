# syntax=docker/dockerfile:1.7
# Pharmy Frontend — hardened multi-stage production image (Phase F8.1).
#
# The Vite build emits a fully static `dist/` directory; nginx (in the root
# compose stack) serves these files directly and reverse-proxies `/api`,
# `/auth`, etc. to the backend service. There is NO node process in the final
# image — the runtime is `nginx:1.27-alpine` with the built assets copied in
# and the production nginx config layered on top.
#
# Build:
#   docker build -t pharmy-web:latest frontend
# Run (handled by docker-compose.production.yml):
#   served by the `frontend` service in the stack

# =============================================================================
# Stage 1 — builder : install npm deps + run vite build
# =============================================================================
FROM node:22-alpine AS builder

ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    CI=true

WORKDIR /build

# Layer 1 — lockfile (changes infrequently). `npm ci` requires it and produces
# a deterministic install from the exact lockfile entries.
COPY package.json package-lock.json ./

# `npm ci` is preferred over `npm install` in CI: it deletes node_modules first
# so no stale local cache is reused, and refuses to mutate the lockfile.
RUN npm ci --no-audit --no-fund --prefer-offline

# Layer 2 — source (changes most frequently). Copy AFTER `npm ci` so the
# dependency install layer is cached across source-only edits.
COPY . .

# Build-time env vars. These are inlined into the bundle at build time — once
# the image is published, the VITE_API_URL inside is fixed. To point at a
# different backend, rebuild with a different build arg.
ARG VITE_API_URL=/api
ARG VITE_SENTRY_DSN=""
ARG VITE_SENTRY_ENVIRONMENT=production
ARG VITE_PRESCRIPTION_ENABLED=true
ENV VITE_API_URL=${VITE_API_URL} \
    VITE_SENTRY_DSN=${VITE_SENTRY_DSN} \
    VITE_SENTRY_ENVIRONMENT=${VITE_SENTRY_ENVIRONMENT} \
    VITE_PRESCRIPTION_ENABLED=${VITE_PRESCRIPTION_ENABLED}

# `npm run build` runs `tsc -b && vite build`. A failure here is non-zero and
# fails the image build — there is no "degraded" production image.
RUN npm run build

# Strip the dev-only source maps + TypeScript build cache from the output so
# they do not bloat the runtime layer. The app code is already transpiled by
# Vite; the .map files are for local debugging only.
RUN find /build/dist -name "*.map" -delete

# =============================================================================
# Stage 2 — runtime : nginx serving the static dist + a cache-friendly config
# =============================================================================
FROM nginx:1.27-alpine AS runtime

# Phase F9 Part 6: tini as PID 1 (signal forwarding + zombie reaping).
# P1-19 fix: also install `gettext` for the `envsubst` binary the entrypoint
# uses to render ${PUBLIC_DOMAIN} / ${API_DOMAIN} in the bind-mounted
# production config. The base nginx:alpine image does not include it.
RUN apk add --no-cache tini gettext

# Hide the nginx version in headers + error pages.
# (Default for stock nginx, but we set it explicitly so a future base-image
# bump does not silently re-enable it.)
RUN sed -i 's/# server_tokens off;/server_tokens off;/' /etc/nginx/nginx.conf || true

# Drop the default nginx static site — we provide our own config that doubles
# as the reverse proxy (see infra/nginx/nginx.production.conf in the repo).
# P1-19 fix: keep this rm so the entrypoint can write the envsubst-rendered
# config to /etc/nginx/conf.d/default.conf without colliding with the stock
# file. The compose bind-mount now targets /etc/nginx/templates/ instead.
RUN rm -f /etc/nginx/conf.d/default.conf

# Copy the entrypoint. P1-19 fix: the entrypoint runs envsubst on the
# production config (mounted at /etc/nginx/templates/default.conf.template
# by docker-compose.production.yml) and writes the rendered output to
# /etc/nginx/conf.d/default.conf before exec'ing nginx. This is the same
# pattern the stock nginx:alpine image uses, but the stock entrypoint is
# replaced with tini as PID 1 so it has been wired by hand.
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod 0555 /usr/local/bin/docker-entrypoint.sh

# Copy the static dist from the builder. nginx serves /usr/share/nginx/html
# from the `server { root …; }` directive in our config.
COPY --from=builder /build/dist /usr/share/nginx/html

# Non-root runtime user. nginx:alpine ships with the `nginx` user (UID 101);
# we run as that user so a process escape in the server still lands on a
# low-privilege account.
# Stock alpine nginx runs as root in the master + nginx in workers; this
# override makes the master process also run as nginx.
RUN sed -i 's|^user .*|user nginx;|' /etc/nginx/nginx.conf

# Persistent cache directory for any reverse-proxy cache files (none today,
# but the dir is referenced in the production config).
# P1-19 fix: chown /etc/nginx/conf.d too — the entrypoint writes the
# envsubst-rendered config there, and the USER nginx directive below
# would otherwise lack write permission on the directory.
RUN mkdir -p /var/cache/nginx /var/log/nginx /etc/nginx/templates && \
    chown -R nginx:nginx /var/cache/nginx /var/log/nginx /usr/share/nginx/html /etc/nginx/templates /etc/nginx/conf.d

# Healthcheck: the nginx default page returns 200. We use that — any deeper
# probe would require the API to be reachable, which is a different concern.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1

USER nginx

EXPOSE 80

# Phase F9 Part 6: tini as PID 1 (signal forwarding + zombie reaping).
# P1-19 fix: the entrypoint runs envsubst on the bind-mounted config
# template, then execs the CMD (nginx -g 'daemon off;'). tini is the
# outermost wrapper; the entrypoint is PID-behind-tini; nginx is the
# innermost process and inherits the env from the entrypoint.
ENTRYPOINT ["tini", "--", "/usr/local/bin/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]

#!/bin/sh
# Pharmy frontend entrypoint.
#
# P1-19 fix: the bind-mounted nginx config uses ${PUBLIC_DOMAIN} and
# ${API_DOMAIN} placeholders. Docker Compose does NOT interpolate variables
# in bind-mounted file contents — only in the compose YAML itself — so the
# literal ${VAR} text reaches nginx and the config fails to start with
#   nginx: [emerg] unknown "public_domain" variable
# on every container boot. The previous Dockerfile comment claimed envsubst
# was unnecessary but the file as shipped to the host still has the
# placeholders.
#
# This entrypoint follows the stock nginx:alpine convention: the config is
# mounted at /etc/nginx/templates/default.conf.template, envsubst is run
# on it, and the rendered output is written to /etc/nginx/conf.d/default.conf
# (the path nginx actually loads via the `include /etc/nginx/conf.d/*.conf;`
# in the main /etc/nginx/nginx.conf). `envsubst` is provided by the `gettext`
# package; the base image does not include it, so it is installed in the
# Dockerfile.
set -eu

TEMPLATE="/etc/nginx/templates/default.conf.template"
RENDERED="/etc/nginx/conf.d/default.conf"

if [ ! -f "${TEMPLATE}" ]; then
    echo "[entrypoint] ERROR: ${TEMPLATE} not found — the compose bind-mount is missing." >&2
    exit 1
fi

# Render: substitute ONLY the variables we explicitly allow-list. The
# default envsubst substitutes every $VAR / ${VAR} it sees — which would
# mangle nginx variables like $uri, $host, $remote_addr, $scheme, etc.
# that appear throughout the config (and that have nothing to do with the
# envsubst task). Passing a space-separated list of variable names limits
# the substitution to those vars and leaves the nginx variables alone.
# Reference: gettext envsubst(1) — `If only a subset of the shell
# variables are to be substituted, give their names as arguments to
# envsubst.`
envsubst '${PUBLIC_DOMAIN} ${API_DOMAIN}' < "${TEMPLATE}" > "${RENDERED}"
echo "[entrypoint] rendered ${TEMPLATE} -> ${RENDERED}"

# Hand off to the original CMD (tini is PID 1; this exec is PID-behind-tini).
exec "$@"

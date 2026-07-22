# P1-17 fix: bake bash, dcron, openssl, shred, findutils, coreutils, tzdata
# into a custom image. The previous setup ran `apk add` on every container
# start (restart policy fire, daemon restart, host reboot) — a network
# partition at boot meant the backup container never started and no backup
# was taken, blowing RPO from 1h to 25h+ silently. With dependencies baked
# in, the image is hermetic at runtime: no network access required.
FROM postgres:16-alpine

RUN apk add --no-cache \
        bash \
        dcron \
        coreutils \
        findutils \
        openssl \
        shred \
        tzdata

# Default entrypoint is overridden by docker-compose.production.yml to
# write the crontab and start crond. We do not set it here so the image
# can also be used for one-shot (`docker compose run --rm backup ...`).

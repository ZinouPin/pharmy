# Disaster Recovery (Phase F8.20)

This document covers the procedure for restoring the platform from a
backup after a catastrophic failure (data corruption, accidental DROP,
host loss, etc.). The "production database is gone, what do I do" runbook.

## TL;DR

```bash
# Stop the stack and bring the database back from the most recent backup
sudo ./infra/scripts/disaster-recovery.sh

# Verify
curl -fsS https://${PUBLIC_DOMAIN}/health/ready
```

The script is idempotent and self-contained; it does not require any
extra tools beyond `docker`, `curl`, and the compose stack itself.

## Recovery targets (RPO / RTO)

| Plan | RPO (data loss window) | RTO (time to restore) |
|------|------------------------|------------------------|
| Default (daily 03:00 UTC) | up to 24h | 5-15 min for a 1GB DB |
| With WAL archiving on Postgres | near-zero | 10-30 min (replay) |
| Multi-region replicas | < 1 minute | 1-5 min (DNS flip) |

The default plan is what `docker-compose.production.yml` ships. The other
two require additional infrastructure (S3 WAL archive, read replica in
another region) and are out of scope for Phase F8.

## What is backed up

* **Database:** `pg_dump --no-owner --clean --if-exists` → `.sql.gz`.
  This is a *logical* dump (SQL text), not a *physical* one. Pros:
  portable, inspectable, version-independent. Cons: slower to restore
  than `pg_restore` of a custom-format dump.
* **Uploads:** tar + gzip of the `uploads/` volume. Includes every
  prescription image and pharmacist proof document ever uploaded.
* **Manifest:** SHA256 of both files, written next to them. The
  restore verifies the manifest before doing anything destructive.

## What is NOT backed up

* **Docker volumes other than `uploads/` and `pgdata/`.** If you bind
  the `redis_data` volume to host disk, back it up separately.
* **TLS certificates.** These are on host disk in `./infra/certs/`.
  Back them up the same way as `.env.production` and `.env.secrets`.
* **Secrets.** `.env.secrets` is the source of truth for production
  secrets. Losing it means rotating every credential.
* **Grafana dashboards.** These live in the `grafana_data` volume; if
  you want them preserved, back up the volume separately.

## Step-by-step recovery

### 1. Stop the running stack

```bash
cd /opt/pharmy
docker compose -f docker-compose.production.yml stop backend frontend
```

Postgres + redis stay up — we need them.

### 2. Choose the backup

```bash
ls -lt backups/pharmy-DB-*.sql.gz | head -5
# Pick the timestamp (suffix) of the backup you want, e.g. 20260115T030000Z
```

### 3. Run the script

```bash
# Default: most recent
sudo ./infra/scripts/disaster-recovery.sh

# Or with a specific backup
sudo BACKUP_TIMESTAMP=20260115T030000Z ./infra/scripts/disaster-recovery.sh
```

The script:
1. Verifies the compose stack is reachable and the backup dir exists.
2. Stops `backend` and `frontend` (postgres + redis stay up).
3. Drops + recreates the `pharmy` database.
4. Restores the DB from the `.sql.gz`.
5. Restores the uploads tree from the `.tar.gz`.
6. Restarts `backend` + `frontend`.
7. Waits for `/health/ready` to return 200.

### 4. Verify

```bash
# Backend is up
curl -fsS http://127.0.0.1:8000/health/ready
# {"status":"ok","checks":{...}}

# Public-facing
curl -fsS https://${PUBLIC_DOMAIN}/health/ready

# Smoke-test a known row exists
docker compose -f docker-compose.production.yml exec db \
  psql -U pharmy -d pharmy -c "SELECT count(*) FROM users;"
```

## What if the backup itself is corrupt?

The script verifies the SHA256 manifest before doing anything destructive
(that's `restore.sh`'s job, which `disaster-recovery.sh` uses). If the
manifest is bad:

1. The script aborts before touching the live database.
2. Investigate the storage layer (disk failure?).
3. Pull a backup from off-site (S3, off-host rsync) — see "Off-host
   backups" below.
4. Re-run with `BACKUP_TIMESTAMP=<other-timestamp>`.

If the manifest is good but the DB restore fails (corrupt pg_dump
contents), the live database is untouched (the script drops the DB only
*after* the manifest check passes). Re-run with an older backup.

## Volume rollback (uploads only)

If the database is fine but a batch of new uploads is corrupt or
incorrect, restore just the uploads tree:

```bash
docker compose -f docker-compose.production.yml stop backend
docker compose -f docker-compose.production.yml exec backend \
  rm -rf /app/uploads/*
docker compose -f docker-compose.production.yml exec backend \
  sh -c "tar -xzf - -C /app/uploads" < backups/pharmy-UPLOADS-<ts>.tar.gz
docker compose -f docker-compose.production.yml up -d backend
```

The image URL routes (`/api/requests/{id}/image`) are content-addressed,
so old image IDs continue to serve from the restored tree.

## Off-host backups (recommended)

The host disk is the primary failure mode (the same fire that takes the
DB probably takes the backups). Configure an off-host copy:

```bash
# Add to root crontab: nightly rsync to an off-host storage
0 4 * * *  rsync -a --delete /opt/pharmy/backups/ backup-pull@offhost:/srv/pharmy-backups/
```

Or, for cloud backups, use `rclone` to sync to S3/R2/B2. The Pharmy
backup format (`.sql.gz` + `.tar.gz` + `.sha256`) is plain — no
proprietary tooling required.

## Testing the procedure

Run `disaster-recovery.sh` quarterly as a drill:

1. Spin up a temporary VPS (any size — the script is idempotent).
2. Copy the production backups to it (rsync).
3. Clone the repo, populate `.env.production` + `.env.secrets`, run
   `init-secrets.sh`.
4. Run `disaster-recovery.sh` end-to-end.
5. Verify the public health check returns OK.
6. Tear down the temp VPS.

This validates the procedure (not just the script) and surfaces any
missing documentation before a real incident.

## When all else fails

If `disaster-recovery.sh` itself is broken (e.g. the script is on the
lost host and the off-host backup is older than the script), restore by
hand from a fresh host:

```bash
# 1. Install docker + compose on a new host
curl -fsSL https://get.docker.com | sh
usermod -aG docker ${USER}

# 2. Clone the repo
git clone <repo-url> /opt/pharmy
cd /opt/pharmy

# 3. Copy secrets + certs from your password manager / off-host store
scp backup-pull@offhost:/srv/pharmy-backups/.env.production /opt/pharmy/
scp backup-pull@offhost:/srv/pharmy-backups/.env.secrets /opt/pharmy/
scp -r backup-pull@offhost:/srv/pharmy-backups/infra/certs /opt/pharmy/infra/

# 4. Bootstrap secrets + cert
./infra/scripts/init-secrets.sh
./infra/scripts/init-letsencrypt.sh ops@example.com

# 5. Bring the stack up
docker compose -f docker-compose.production.yml up -d
```

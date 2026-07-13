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
hand from a fresh host. The full **complete VPS loss** scenario below
covers every step from a bare Linux install to a verified healthy
production.

### Complete VPS loss — full procedure (Phase F8.6 Part 8)

The steps below assume the off-host backup contains the encrypted
DB dumps + the uploads tarballs. The actual encrypted artifacts live
in the `backups/` directory of the off-host mirror; the secrets live
in a password manager (1Password / Bitwarden / Vault); the TLS certs
live in a separate, off-host store as a `.tar.gz` of `infra/certs/`.

**RTO estimate:** 30–90 minutes for a routine restore (all steps
below executed in order, with the operator in front of a terminal).
**RPO:** ≤24 hours (the daily backup cron), improved to ≤1 hour if
the hourly backup cron is enabled.

| # | Step | Command / Action | Time |
|---|------|-------------------|------|
| 1 | **Provision a new VPS** | Any provider (Contabo, Hetzner, OVH, DigitalOcean, AWS EC2, Azure VM). Minimum: 2 vCPU / 4 GB / 40 GB disk / public IPv4. | 5 min |
| 2 | **Install Docker + Compose v2** | `curl -fsSL https://get.docker.com \| sh && usermod -aG docker $USER && newgrp docker` (or log out + back in). | 5 min |
| 3 | **Harden the host** | `./infra/scripts/harden-host.sh` (UFW + fail2ban + sshd hardening). | 5 min |
| 4 | **Clone the repo** | `git clone <repo-url> /opt/pharmy && cd /opt/pharmy && git checkout <known-good-tag>` | 1 min |
| 5 | **Pull the encrypted backup** | `rsync -av backup-pull@offhost:/srv/pharmy-backups/<date>/ ./backups/` | 5 min |
| 6 | **Restore secrets + certs** | From the password manager: paste `.env.production` and `.env.secrets` into `/opt/pharmy/`. From the off-host cert store: `tar -xzf certs-<date>.tar.gz -C /opt/pharmy/infra/`. | 5 min |
| 7 | **Bootstrap secrets + cert** | `./infra/scripts/init-secrets.sh && ./infra/scripts/init-letsencrypt.sh ops@yourdomain.com` (or restore the existing `infra/certs/` if you have it). | 10 min |
| 8 | **Restore the database** | `BACKUP_DIR=./backups ./infra/scripts/disaster-recovery.sh` (script prompts before clobbering the new DB). | 15 min |
| 9 | **Bring the stack up** | `docker compose -f docker-compose.production.yml up -d` | 5 min |
| 10 | **Wait for healthy** | `./infra/scripts/wait-for-healthy.sh backend 180 && ./infra/scripts/wait-for-healthy.sh frontend 60` | 5 min |
| 11 | **Update DNS** | Point `${PUBLIC_DOMAIN}` (and `${API_DOMAIN}`) at the new VPS's public IP. The TTL on the records should be ≤300s (operator-set in advance; this is why we recommend a 5-minute TTL on `A` records). | 5–60 min (depends on DNS TTL) |
| 12 | **TLS re-issuance** | If the existing certs are still valid (under 60 days old), nginx picks them up after a reload (`docker compose exec frontend nginx -s reload`). If they're expired, run `./infra/scripts/init-letsencrypt.sh` to re-issue via Let's Encrypt. | 5 min (reload) / 5 min (re-issue) |
| 13 | **Run the smoke tests** | `BASE_URL=https://${PUBLIC_DOMAIN} ./infra/scripts/smoke.sh` | 1 min |
| 14 | **Restore monitoring** | `docker compose -f docker-compose.monitoring.yml up -d` then `./infra/scripts/wait-for-healthy.sh monitoring 60` | 5 min |
| 15 | **Post-incident review** | Open a follow-up issue with: root cause, why the off-host backup wasn't fresh enough, RTO vs. measured, and any gaps surfaced. | 1 day |

**Verification checklist** (run AFTER every full restore):

* [ ] `curl -fsS https://${PUBLIC_DOMAIN}/health/ready` returns 200 with `{"status":"ok","checks":{"database":"ok",...}}`.
* [ ] `curl -fsS https://${PUBLIC_DOMAIN}/` returns the frontend HTML.
* [ ] A known patient can log in and see their request history.
* [ ] A known pharmacist can log in and see the active feed.
* [ ] `docker compose ps` shows all services healthy.
* [ ] `./infra/scripts/verify-backup.sh` against a fresh backup completes with "verified OK".
* [ ] Prometheus + Grafana show the new host's metrics; no alerts firing.
* [ ] The off-host backup mirror is confirmed to be receiving fresh backups (`ls -la backups/ | head`).

**Pre-incident prerequisites** (these MUST be in place before an
incident):

* [ ] Off-host backup mirror running and tested monthly.
* [ ] Password manager entry for `${PUBLIC_DOMAIN}` containing: host IP, SSH key, `.env.production`, `.env.secrets`, backup encryption key, GHCR pull token.
* [ ] TLS certs backed up off-host (last successful backup date).
* [ ] DNS TTL on the `A` record ≤ 5 minutes (so step 11 propagates fast).
* [ ] The current `IMAGE_TAG` for backend + frontend is documented (so step 4's `git checkout` is known).
* [ ] The infra/scripts files are committed to the repo (they are) AND the off-host mirror includes a recent `git fetch` of the repo.

### RTO / RPO summary

| Scenario | RTO | RPO |
|---|---|---|
| Container crash / OOM (no data loss) | 30 s (compose restart) | 0 |
| Bad deploy, rollback to previous image | ~5 min (pre-migration backup + deploy) | 0 (no DB change) |
| Destructive migration, DB restore from pre-migration backup | ~15 min (decrypt + restore + verify) | 0 (we have the pre-migration snapshot) |
| Single-volume loss (DB or uploads) | ~20 min (`disaster-recovery.sh` from latest encrypted backup) | ≤24 h (daily) |
| Single-host loss, same-DC restore | ~30 min (steps 1–15 above, no DNS change) | ≤24 h |
| Single-host loss, off-DC restore (DNS repoint) | 30–90 min | ≤24 h |
| Multi-host loss (DC outage), off-region restore | 1–2 h | ≤24 h |
| Region-wide disaster (provider outage), cold start in new provider | 1–2 h | ≤24 h |
| Catastrophic (all backups lost) | n/a — data is gone | total loss |

### Restoration verification cadence

* **Every backup** — `infra/scripts/backup-cron.sh` already runs `openssl
  enc -d` as a third integrity check (round-trip the encryption key +
  the artifact). A failed round-trip fails the backup with a structured
  alert.
* **Every week** — the `Weekly Restore Verify` GitHub Actions workflow
  runs `verify-backup.sh` against the most recent backup. A failure
  pages the on-call.
* **Every quarter** — a manual full DR exercise: take a snapshot of
  the production host, restore it into a throwaway VPS, run the full
  smoke test, tear it down. This is the only way to validate the
  end-to-end procedure (not just the script).

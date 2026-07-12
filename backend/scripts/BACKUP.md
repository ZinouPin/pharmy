# Backup & Recovery Runbook (Phase 12 O7)

## What is backed up
- **Database** — full logical dump via `pg_dump` (every table, the alembic
  version, audit logs, etc.), gzip-compressed. Plain SQL so it is
  human-inspectable.
- **Uploads** — the `uploads/` tree (medication-request images + pharmacist
  proof documents), tar+gzip.
- **Manifest** — SHA256 of both artifacts, used by `restore.sh` to fail-fast
  on corruption.

## RPO / RTO
- **RPO** (how much data you can lose): equals the backup cadence. With an
  **hourly** cron, RPO ≤ **1 hour**. With daily, RPO ≤ 24 hours.
- **RTO** (how long to recover): ~**5–15 minutes** for a full restore,
  dominated by DB reload time. Uploads restore is fast (tar -x).

## Schedule (recommended)
Hourly DB backup + daily uploads backup, from a single host (cron). The DB
and uploads are restored independently so you can recover either alone.

```
# hourly DB
0 * * * * cd /opt/pharmy/backend && ./scripts/backup.sh >> /var/log/pharmy-backup.log 2>&1
```

(backup.sh backs up BOTH db and uploads each run; if you want them split,
wrap it and pass `BACKUP_DIR` or run two cron lines with different
`RETENTION_DAYS`. The single script is the simplest correct option.)

## Procedure: backup
```bash
cd /opt/pharmy/backend
./scripts/backup.sh
# -> backups/pharmy-DB-<ts>.sql.gz
# -> backups/pharmy-UPLOADS-<ts>.sql.gz
# -> backups/pharmy-MANIFEST-<ts>.sha256
```
Verify off-host: copy `backups/` to object storage / a different machine
daily. A backup that only lives on the same host as the DB is not a backup.

## Procedure: restore (DESTRUCTIVE)
```bash
cd /opt/pharmy/backend
# Dry-check the manifest first:
./scripts/restore.sh 20260621T120000Z        # prompts for confirmation
# Non-interactive (cron/CI):
RESTORE_CONFIRM=yes ./scripts/restore.sh 20260621T120000Z all
# Or single-target:
RESTORE_CONFIRM=yes ./scripts/restore.sh 20260621T120000Z db
RESTORE_CONFIRM=yes ./scripts/restore.sh 20260621T120000Z uploads
```

After a DB restore:
1. `alembic upgrade head` (idempotent; ensures the schema is at head).
2. Restart the app so the connection pool reattaches: `docker compose restart app`.
3. Hit `/health/ready` — must return 200 with `database: ok`,
   `migrations: <head>`.

## Restoration drill (required before trusting backups)
Run a restore into a throwaway database once per release to PROVE the
pipeline works end-to-end:
```bash
createdb pharmy_drill
DATABASE_URL=postgresql+psycopg://user:pass@host/pharmy_drill \
  RESTORE_CONFIRM=yes ./scripts/restore.sh <ts> db
# then drop pharmy_drill
```
If the drill fails, the backup is worthless — fix before relying on it.

## Retention
`RETENTION_DAYS` (default 30) prunes `*.gz` + manifests older than N days.
Set higher if compliance requires longer retention.

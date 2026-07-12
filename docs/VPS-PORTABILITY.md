# VPS Provider Portability (Phase F8.22)

The Pharmy deployment is designed to be portable across VPS
providers with **zero** code changes. The only differences are
operational (firewall UI, DNS UI, console access).

## What stays the same

- All Docker images and tags
- All compose files (`docker-compose.production.yml`,
  `docker-compose.monitoring.yml`)
- All env vars and secrets
- All scripts under `infra/scripts/`
- All nginx / postgres / redis configs
- All GitHub Actions workflows
- All cron schedules

## What changes per provider

| Concern | Where it lives | Change |
|---------|----------------|--------|
| Firewall | Provider's web panel + UFW on the host | Open 22/80/443 in BOTH |
| DNS A record | Provider's DNS / external registrar | Point `app.example.com` at the VPS IPv4 |
| Reverse DNS | Provider's panel | Set to `app.example.com` |
| Backups off-host | rsync target / S3 / rclone | Configure in `infra/scripts/` |
| Console access | Provider's "VNC into the VM" feature | Use if SSH breaks |
| Block storage | Provider's volume API | Not needed for single-node; the docker volumes are on the local disk |
| Snapshots | Provider's snapshot feature | Useful for full-host backups; do not rely on them in place of the DB+UPLOADS backups |
| Marketplace AMIs | AWS / Azure only | Not used; the OS is a fresh Ubuntu |

## Provider comparison (operational impact)

| Provider | Time to first deploy | Recurring cost (4 vCPU / 4 GB / 80 GB) | Notes |
|----------|----------------------|--------------------------------------|-------|
| Contabo | ~10 min | ~€8/mo | Cheapest, generous bandwidth. Disk I/O is slow on cheap tiers. |
| Hetzner | ~5 min | ~€7/mo | Fast NVMe. Cloud firewall requires dual config (panel + UFW). |
| OVH | ~10 min | ~€8/mo | Solid. VPS panel is OpenStack-flavoured. |
| DigitalOcean | ~3 min | $24/mo | Best UX. Block storage + snapshots are first-class. |
| AWS EC2 | ~15 min | ~$30/mo (t3.small) | Most expensive. Use EBS gp3, not instance store. |
| Azure VM | ~15 min | ~$30/mo (B2s) | NSG + firewall both need to allow 22/80/443. |
| Generic Ubuntu VPS | ~10 min | varies | No provider-specific APIs. |

## Migration between providers

1. Provision a new VPS (any size ≥ minimum spec).
2. Run the [first-time setup](DEPLOYMENT.md#first-time-setup) steps.
3. Copy `.env.production`, `.env.secrets`, `infra/certs/`, and
   `infra/secrets/` from the old host (rsync / scp).
4. Run `init-secrets.sh` (regenerates the secret files; safe to
   re-run).
5. Update the DNS A record to point at the new VPS IP.
6. Wait for TTL expiry (often 1h).
7. Run `disaster-recovery.sh` to restore the most recent DB+UPLOADS
   backup onto the new host.
8. Verify `https://app.example.com/health/ready` returns 200.
9. Decommission the old VPS.

Total downtime: the DNS TTL window (typically 5 min - 1h).

## Why no provider-specific code

- We use **plain Docker Compose**, not Kubernetes, ECS, or AKS.
- We use **plain PostgreSQL**, not RDS or Cloud SQL.
- We use **plain Redis**, not ElastiCache or Azure Cache.
- We use **plain nginx**, not ALB or Application Gateway.
- We use **plain certbot**, not ACM or App Service Managed Certs.
- We use **plain Prometheus + Grafana**, not CloudWatch or Azure Monitor.

Every layer can be replaced by a managed equivalent later, but the
default deployment does not lock you in.

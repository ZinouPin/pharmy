# Deployment Guide (Phase F8.21)

End-to-end deployment documentation for Pharmy on a generic Linux
VPS. Works on any provider that gives you a rootable Ubuntu 22.04 / 24.04
VM: Contabo, Hetzner, OVH, DigitalOcean, AWS EC2, Azure VM, generic.

> **Already deployed once?** Use the [update procedure](#updating-the-application)
> below — it does NOT require re-reading the first-deploy section.

## Contents

1. [Prerequisites](#prerequisites)
2. [First-time setup](#first-time-setup)
3. [Configuring the environment](#configuring-the-environment)
4. [Configuring Docker secrets](#configuring-docker-secrets)
5. [First deployment](#first-deployment)
6. [HTTPS setup](#https-setup)
7. [Updating the application](#updating-the-application)
8. [Rollback](#rollback)
9. [Restore from backup](#restore-from-backup)
10. [Monitoring + alerting](#monitoring--alerting)
11. [Troubleshooting](#troubleshooting)
12. [VPS provider notes](#vps-provider-notes)

---

## Prerequisites

### Hardware (minimum / recommended)

| Component | Minimum | Recommended |
|-----------|---------|-------------|
| CPU | 2 vCPU | 4 vCPU |
| RAM | 2 GB | 4 GB |
| Disk | 40 GB SSD | 80 GB SSD |
| Bandwidth | 1 TB/month | 5 TB/month |

The stack runs comfortably on a €4-8/month VPS. Postgres + Redis are
in-process (on the host) inside the docker stack; for a single-node
deployment this is fine. For 8+ GB / 4+ vCPU hosts, tune
`infra/postgres/postgresql.conf` (shared_buffers, work_mem) upward.

### Software

- Ubuntu 22.04 LTS or 24.04 LTS
- A non-root user with `sudo` access
- An SSH keypair
- A registered domain with DNS pointing at the VPS IP
- Outbound HTTPS (port 443) from your laptop to the VPS for the initial
  SSH tunnel to Grafana / Prometheus
- Outbound SMTP (optional, for Let's Encrypt expiry alerts)

---

## First-time setup

### 1. Provision the VPS

Pick any provider. Boot Ubuntu 22.04 or 24.04, allocate a static IPv4
address, and set the reverse DNS to your domain (e.g. `app.example.com`).
Many providers set this in the panel after creation.

### 2. SSH in as root (one last time)

```bash
ssh root@<vps-ip>
```

### 3. Create a non-root user

```bash
adduser deploy
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh
# Paste your public key here (cat ~/.ssh/id_ed25519.pub | pbcopy)
nano /home/deploy/.ssh/authorized_keys
chmod 700 /home/deploy/.ssh
chmod 600 /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
```

Test the new user from a separate terminal:

```bash
ssh deploy@<vps-ip>
sudo whoami    # should print 'root'
```

### 4. Harden the host

From the new user, clone the repo and run the hardening script:

```bash
git clone <your-repo-url> /opt/pharmy
cd /opt/pharmy
sudo ./infra/scripts/harden-host.sh
```

The script:
- Installs + configures UFW (allows 22, 80, 443 only)
- Installs + configures fail2ban (3 retries → 1h ban)
- Disables root SSH and password auth
- Restarts sshd

**Test the new config from a fresh terminal before closing the root
session.** Once `ssh deploy@<vps-ip>` works with your key, you can log
out as root forever.

### 5. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker deploy
newgrp docker
docker --version
docker compose version
```

---

## Configuring the environment

### 1. Create the production env file

```bash
cd /opt/pharmy
cp .env.production.example .env.production
nano .env.production
```

Fill in at minimum:

| Variable | Example |
|----------|---------|
| `PUBLIC_DOMAIN` | `app.example.com` |
| `API_DOMAIN` | `api.example.com` (or empty) |
| `LETSENCRYPT_EMAIL` | `ops@example.com` |
| `TRUSTED_HOSTS` | `app.example.com,api.example.com` |
| `FRONTEND_URL` | `https://app.example.com` |

### 2. Verify the DNS A record

```bash
dig +short app.example.com
# Should return the VPS IP
```

Let's Encrypt **will refuse to issue a cert** if this doesn't match.

---

## Configuring Docker secrets

```bash
cp .env.secrets.example .env.secrets
nano .env.secrets
```

Fill in the three REQUIRED keys with strong random values:

```bash
# Generate a strong random secret
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

| Key | Notes |
|-----|-------|
| `POSTGRES_PASSWORD` | DB password; used by the app, the backup container, and the certbot webroot. |
| `REDIS_PASSWORD` | Redis password. |
| `JWT_SECRET_KEY` | The app's JWT signing key. Rotating this invalidates ALL outstanding tokens. |

Run the init script:

```bash
./infra/scripts/init-secrets.sh
```

This writes `infra/secrets/*.txt` (mode 600). The compose stack mounts
them read-only as `/run/secrets/*` in the containers that need them.

> The `.env.secrets` file on the host is the source of truth. Back it up
> somewhere safe (a password manager is fine). Re-running
> `init-secrets.sh` overwrites the secret files in `infra/secrets/`,
> then the next `docker compose up -d` picks up the new values.

---

## First deployment

### 1. Issue the Let's Encrypt certificate

```bash
# The compose stack must NOT be running yet (port 80 is bound by it).
# The init-letsencrypt.sh script runs certbot in standalone mode.
sudo ./infra/scripts/init-letsencrypt.sh ops@example.com
```

This:
- Boots a temporary certbot container
- Issues a real (non-staging) cert for `app.example.com`
- Persists the cert to `./infra/certs/`
- Prints a reminder to bring up the stack

### 2. Bring up the full stack

```bash
docker compose -f docker-compose.production.yml pull
docker compose -f docker-compose.production.yml up -d
```

This starts postgres, redis, backend, frontend, backup, and certbot.
`up -d` is non-interactive; subsequent deploys use the same command.

### 3. Watch the logs

```bash
docker compose -f docker-compose.production.yml logs -f --tail=100
# Ctrl+C to detach
```

### 4. Wait for the backend to be ready

```bash
./infra/scripts/wait-for-healthy.sh backend 120
./infra/scripts/wait-for-healthy.sh frontend 60
```

### 5. Verify

```bash
# Health (DB + migrations + scheduler)
curl -fsS https://app.example.com/health/ready
# {"status":"ok","checks":{"database":"ok","migrations":"ok","scheduler":"ok"}}

# The frontend (static assets)
curl -fsSI https://app.example.com/ | head -1
# HTTP/2 200
```

### 6. Bootstrap an admin

```bash
docker compose -f docker-compose.production.yml exec backend \
  python scripts/create_admin.py --phone 0990000999 --password "$(openssl rand -base64 16)" --name "Platform Admin"
```

Save the password in your password manager. The default phone
`0990000999` is the dev seed value; change it before going live.

---

## HTTPS setup

Already handled by step 1 of the first-deployment. The certbot container
renews every 12 hours via the `certbot renew --webroot` command. After
a successful renewal, a post-hook reloads nginx (the cert files are
re-read). No operator action required.

To verify the cert chain is healthy:

```bash
curl -vI https://app.example.com/ 2>&1 | grep -E 'subject:|issuer:|expire date:'
# Or, from any host:
echo | openssl s_client -connect app.example.com:443 -servername app.example.com 2>/dev/null | openssl x509 -noout -dates
```

### Adding a new domain

If you later add `admin.example.com` to the same deployment:

```bash
# Add the new domain to PUBLIC_DOMAIN in .env.production
# Add the new domain to TRUSTED_HOSTS in .env.production
# Update infra/nginx/nginx.production.conf's $PUBLIC_DOMAIN list
# Update infra/monitoring/alertmanager.yml (if alerting on the new host)

# Reissue the cert with the additional domain
sudo ./infra/scripts/init-letsencrypt.sh ops@example.com
# (the certbot certonly invocation will ask for the new SAN)

# Reload nginx to pick up the new cert
docker compose -f docker-compose.production.yml exec frontend nginx -s reload
```

---

## Updating the application

There are three paths to update, in increasing automation:

### A. Manual pull + restart (no downtime expected, but no rollback)

```bash
cd /opt/pharmy
git pull
docker compose -f docker-compose.production.yml pull backend frontend
docker compose -f docker-compose.production.yml up -d --no-deps backend frontend
./infra/scripts/wait-for-healthy.sh backend 120
```

### B. CI-driven (GitHub Actions)

If you set up the secrets in `.github/workflows/deploy.yml`, pushing to
`main` triggers:

1. Backend + frontend image build (with cache)
2. Trivy vulnerability scan
3. Image push to GHCR
4. SSH into the VPS, rsync the repo
5. Pull new images, restart containers
6. Wait for health
7. Automatic rollback on failure

See `.github/workflows/deploy.yml` for the full pipeline.

### C. Blue/green (advanced)

Out of scope for the default deployment; the CD pipeline can be extended
to stand up a parallel stack and flip a load-balancer. Documented as
Topology B in `backend/DEPLOYMENT.md`.

### After any update

- Check the application log: `docker compose logs -f backend`
- Check the public health: `curl -fsS https://app.example.com/health/ready`
- Check the metrics endpoint: `curl -fsS http://127.0.0.1:9090/-/ready` (after enabling monitoring)
- Verify a known user can log in (and a notification is delivered)

---

## Rollback

If an update is bad:

### Image-level rollback (CD-driven)

The CD pipeline captures the previous image tag in `.current-tag` and
re-deploys it on failure. To manually trigger a rollback:

```bash
# Pick the previous tag (visible in deploy logs or docker images)
ssh deploy@vps "cat /opt/pharmy/.current-tag"
# Set IMAGE_TAG to the previous one and re-run the deploy step
```

### Code-level rollback (manual)

```bash
cd /opt/pharmy
git log --oneline -5
# pick the commit you want
git checkout <commit-sha>
docker compose -f docker-compose.production.yml build backend frontend
docker compose -f docker-compose.production.yml up -d --no-deps backend frontend
```

### Database rollback (destructive)

If the new code migrated the schema in a way that breaks the old code,
you may also need to roll back migrations. **This requires care** —
running an `alembic downgrade` while the old code is up may produce a
schema the new code can't read.

Procedure:

1. Stop the new code (`docker compose stop backend`).
2. Run `alembic downgrade -1` (or to a specific revision).
3. Roll back the code (`git checkout`).
4. Start the old code (`docker compose up -d backend`).

If the new code added a *required* column, you cannot roll back without
losing data. This is a known constraint of additive migrations; the
project's `alembic/versions/` is structured to keep rollbacks possible
for at least 2 versions back.

---

## Restore from backup

See `docs/DISASTER-RECOVERY.md` for the full procedure. TL;DR:

```bash
sudo ./infra/scripts/disaster-recovery.sh
```

The script restores the most recent DB + uploads backup, restarts the
stack, and verifies the health endpoint. It is idempotent and safe to
re-run.

---

## Monitoring + alerting

### Enable the monitoring stack

```bash
# In .env.production, set:
MONITORING_ENABLED=true
GRAFANA_ADMIN_PASSWORD=$(openssl rand -base64 24)
ALERT_WEBHOOK_URL=https://discord.com/api/webhooks/...

# Bring it up
docker compose -f docker-compose.monitoring.yml --env-file .env.production up -d
```

### Expose Grafana via the public ingress

Add a `/grafana` location block to `infra/nginx/nginx.production.conf`:

```nginx
location /grafana/ {
    proxy_pass http://grafana:3000/;
    # ... proxy_set_header lines as for the backend ...
}
```

Re-pull + restart: `docker compose -f docker-compose.production.yml up -d --no-deps frontend`.

### Receive alerts

The default alertmanager config sends firing alerts to the Discord
webhook configured by `ALERT_WEBHOOK_URL`. The included
`infra/monitoring/alert_webhook.py` translates Prometheus' payload to
Discord's format. To add a Slack or email channel, edit
`infra/monitoring/alertmanager.yml` and add a new receiver.

---

## Troubleshooting

### "Backend unhealthy: database"

```bash
docker compose -f docker-compose.production.yml exec db pg_isready -U pharmy
docker compose -f docker-compose.production.yml logs db | tail -50
```

### "Backend unhealthy: migrations"

```bash
docker compose -f docker-compose.production.yml exec backend alembic current
# The advisory lock + migration script in scripts/migrate.py should have
# brought you to head. If it hasn't, run it manually:
docker compose -f docker-compose.production.yml exec backend python scripts/migrate.py
```

### "frontend is unhealthy"

```bash
docker compose -f docker-compose.production.yml logs frontend | tail -50
docker compose -f docker-compose.production.yml exec frontend nginx -t
```

### "SSE stream not delivering notifications"

The most common cause is the nginx config — `proxy_buffering on` will
hold frames until the response closes. Verify:

```bash
docker compose -f docker-compose.production.yml exec frontend \
  grep -A 5 'notifications/stream' /etc/nginx/conf.d/default.conf
# proxy_buffering off; should be present
```

### "Cert not renewing"

```bash
docker compose -f docker-compose.production.yml logs certbot | tail -20
# Common: rate-limited (5 failures / hour). Wait an hour, or use
# --staging flag for testing.
```

### "Out of disk"

```bash
df -h / /var/lib/docker
docker system df
# Prune old images / containers:
docker system prune -af
# Prune old backup files (the backup container also does this on schedule):
ls -lt /var/lib/docker/volumes/pharmy_backup_storage/_data/ | head
```

### "Lost the .env.secrets file"

The secrets are not recoverable from the running stack (the container
has them in environment, not on disk). You must:

1. Generate new values for POSTGRES_PASSWORD, REDIS_PASSWORD,
   JWT_SECRET_KEY.
2. Update `.env.secrets` and re-run `init-secrets.sh`.
3. For JWT, all existing tokens are invalidated (users log in again).
4. For DB + Redis, the containers must be restarted with the new
   values: `docker compose up -d --force-recreate`.

---

## VPS provider notes

The deployment is provider-agnostic. Below are the provider-specific
bits that DO change between providers:

### Contabo

- Default disk is 50 GB; resize at provisioning to 80+ if you want
  headroom for uploads.
- UFW + Docker work out of the box.

### Hetzner

- Cloud firewalls: open 22, 80, 443 in the firewall panel AND in UFW
  (defence-in-depth).
- Hetzner Cloud volumes are ext4; `node-exporter` reads them fine.

### OVH

- The default VPS image is OpenStack-flavoured; no special config.
- Set the reverse DNS in the OVH panel.

### DigitalOcean

- Use the "Droplet" with "Monitoring" disabled (we run our own).
- Floating IPs are supported (set up before locking down UFW).

### AWS EC2

- The default VPC security group is locked down. Open 22, 80, 443 to
  `0.0.0.0/0` (or your office IP for SSH).
- EBS-backed instances work; instance-store is not persistent.
- Use an IAM role for the EC2 instance if you want to back up to S3.

### Azure VM

- NSG rules + Azure Firewall both need to allow 22, 80, 443.
- Use a Standard SSD (not Standard HDD) for the OS disk.
- Set the Azure Monitor agent OFF; we run our own stack.

### Generic Ubuntu VPS

- Open 22, 80, 443 in the provider's firewall panel.
- Install Docker + harden the host as above.

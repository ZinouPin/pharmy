# Firewall (UFW) Setup (Phase F8.11)

The production stack is designed to be reachable from the public internet
on **only** three ports:

| Port | Protocol | Purpose |
|------|----------|---------|
| 22   | TCP      | SSH operator access (key auth only) |
| 80   | TCP      | Plain HTTP (certbot + 301 redirect to HTTPS) |
| 443  | TCP      | HTTPS (nginx reverse proxy + frontend assets) |

All other ports — 5432 (Postgres), 6379 (Redis), 8000 (backend), 3000 (frontend
dev server) — are bound ONLY to the docker-internal network and never to the
host. The stack's `docker-compose.production.yml` does not publish them.

## Run the hardening script

```bash
# On a fresh Ubuntu 22.04/24.04 host
sudo apt update && sudo apt install -y git
git clone <your-repo-url> pharmy
cd pharmy
sudo ./infra/scripts/harden-host.sh
```

The script:
1. Installs UFW and fail2ban.
2. Resets UFW to a deny-by-default baseline.
3. Allows 22, 80, 443.
4. Enables fail2ban with SSH (3 retries in 10 minutes) and nginx auth jails.
5. Disables root SSH login and password authentication.
6. Restarts sshd (config is validated with `sshd -t` first).

## Verify

```bash
sudo ufw status verbose
# Status: active
# To                         Action      From
# --                         ------      ----
# 22/tcp                     ALLOW IN    Anywhere        # SSH
# 80/tcp                     ALLOW IN    Anywhere        # HTTP
# 443/tcp                    ALLOW IN    Anywhere        # HTTPS
sudo fail2ban-client status sshd
```

## Allowing a temporary debug port (advanced)

To reach the backend directly from a trusted host (e.g. your laptop on a
static IP) without exposing it publicly, add a scoped UFW rule:

```bash
sudo ufw allow from <your-cidr> to any port 8000 proto tcp comment 'backend debug'
# When done:
sudo ufw status numbered
sudo ufw delete <rule-number>
```

Never run `ufw allow 8000` (no source restriction) in production — that
exposes the API to the public internet, defeating the nginx layer.

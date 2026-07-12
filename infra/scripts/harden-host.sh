#!/usr/bin/env bash
# Pharmy — host firewall + SSH hardening (Phase F8.11 + F8.12).
#
# Configures UFW + fail2ban on a fresh Ubuntu 22.04/24.04 host. Idempotent
# — re-running is safe.
#
# WARNING: this script does not install Docker or compose. Run it AFTER
# Docker is set up but BEFORE the production stack is started.
#
# Usage:
#   sudo ./infra/scripts/harden-host.sh
#
# What it does:
#   1. Ensures UFW is installed and sets sane defaults (deny incoming, allow outgoing)
#   2. Allows SSH (22), HTTP (80), HTTPS (443) — and explicitly NOT the
#      postgres / redis / backend ports (those are on the docker network only)
#   3. Enables UFW
#   4. Installs + configures fail2ban with SSH + nginx-auth jail
#   5. Disables root SSH login
#   6. Disables password SSH authentication (keys only)
#   7. Sets sensible SSH timeouts and MaxAuthTries
#   8. Restarts SSH to apply

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "ERROR: must run as root (use sudo)" >&2
  exit 1
fi

# -----------------------------------------------------------------------
# UFW
# -----------------------------------------------------------------------
echo "[harden] installing UFW"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -yq ufw fail2ban

echo "[harden] configuring UFW defaults"
ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw default routed deny

# Open only what is reachable from the public internet.
echo "[harden] opening 22/80/443"
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP (certbot + redirect)'
ufw allow 443/tcp comment 'HTTPS'

# Explicitly DO NOT open:
#   * 5432 (postgres) — internal only
#   * 6379 (redis)    — internal only
#   * 8000 (backend)  — internal only
#   * 3000 (frontend) — internal only (nginx serves 80/443 on its behalf)
# If the operator needs to reach these from another host for debugging,
# they can `ufw allow from <trusted-cidr> to any port 5432 proto tcp` on
# demand, but the default is locked-down.

echo "[harden] enabling UFW"
ufw --force enable
ufw status verbose

# -----------------------------------------------------------------------
# fail2ban — protects SSH + nginx auth attempts
# -----------------------------------------------------------------------
echo "[harden] configuring fail2ban"

cat > /etc/fail2ban/jail.local <<'EOF'
[DEFAULT]
# Ban hosts for 1 hour.
bantime  = 1h
# A host is banned if it produces 5 failures within 10 minutes.
findtime = 10m
maxretry = 5
# Use route (block) instead of iptables-allports for less collateral damage.
banaction = ufw

[sshd]
enabled = true
port    = ssh
filter  = sshd
logpath = %(sshd_log)s
maxretry = 3

[nginx-http-auth]
enabled = true
port    = http,https
filter  = nginx-http-auth
logpath = /var/log/nginx/error.log
EOF

systemctl enable fail2ban
systemctl restart fail2ban

# -----------------------------------------------------------------------
# SSH hardening
# -----------------------------------------------------------------------
echo "[harden] configuring SSH"

SSHD_CONFIG="/etc/ssh/sshd_config"
SSHD_CONFIG_DROPIN="/etc/ssh/sshd_config.d/99-pharmy.conf"

# Drop-in directory is the right way to layer config without touching the
# distro default file (so an apt upgrade won't surprise us).
mkdir -p /etc/ssh/sshd_config.d

cat > "${SSHD_CONFIG_DROPIN}" <<'EOF'
# Pharmy production hardening (Phase F8.12).
# This file is layered on top of the distro default; values here override
# the same keys in /etc/ssh/sshd_config.

# Disable root login entirely. Operators log in as a non-root user and
# escalate with sudo.
PermitRootLogin no

# Public-key authentication only. Password auth is disabled, so brute-force
# attempts against /etc/shadow passwords cannot succeed.
PasswordAuthentication no
ChallengeResponseAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
UsePAM yes

# Limit auth attempts and timeouts.
MaxAuthTries 3
LoginGraceTime 30
ClientAliveInterval 300
ClientAliveCountMax 2
MaxSessions 5

# Only protocol 2 (the only one in any modern openssh).
Protocol 2

# Hide the version banner.
DebianBanner no

# Disallow forwarding (not needed for ops; not used by the app).
AllowAgentForwarding no
AllowTcpForwarding no
X11Forwarding no
PermitUserEnvironment no
EOF

# Validate the resulting config before restarting sshd.
echo "[harden] validating sshd config"
sshd -t

echo "[harden] restarting sshd"
systemctl restart ssh

# -----------------------------------------------------------------------
# Print a summary so the operator sees the final state
# -----------------------------------------------------------------------
echo
echo "================================================================"
echo " Host hardening complete"
echo "================================================================"
echo " UFW:        $(ufw status | head -1)"
echo " fail2ban:   $(systemctl is-active fail2ban)"
echo " sshd:       $(systemctl is-active ssh)"
echo
echo " Make sure you can SSH from THIS host as a non-root user with a"
echo " key in ~/.ssh/authorized_keys BEFORE closing this session. If"
echo " you were root over a password session, you have already lost"
echo " access — restore from the provider's console."
echo "================================================================"

# SSH Hardening (Phase F8.12)

The host's SSH server is hardened by `infra/scripts/harden-host.sh`. The
relevant configuration is layered into `/etc/ssh/sshd_config.d/99-pharmy.conf`
so distro updates do not overwrite it.

## Settings applied

| Setting | Value | Reason |
|---------|-------|--------|
| `PermitRootLogin` | `no` | Operators log in as a non-root user and use `sudo` for elevation. Eliminates the entire class of "root brute-force" attacks. |
| `PasswordAuthentication` | `no` | Public-key only. The only way into the host is by holding the private key. Password leaks (database dumps, phishing, etc.) cannot compromise the host. |
| `ChallengeResponseAuthentication` | `no` | No keyboard-interactive auth (used by some PAM modules). |
| `KbdInteractiveAuthentication` | `no` | OpenSSH 9.4+ synonym for the above. |
| `PubkeyAuthentication` | `yes` | The only allowed method. |
| `MaxAuthTries` | `3` | After 3 failed attempts, the connection drops. |
| `LoginGraceTime` | `30` | 30s to complete the key exchange + auth. |
| `ClientAliveInterval` | `300` | Send a keepalive every 5 minutes. |
| `ClientAliveCountMax` | `2` | Disconnect after 2 unanswered keepalives (10 minutes idle). |
| `MaxSessions` | `5` | Cap concurrent sessions per connection (DoS hardening). |
| `Protocol` | `2` | The only protocol in any modern OpenSSH; explicit for safety. |
| `DebianBanner` | `no` | No version banner in pre-auth banner. |
| `AllowAgentForwarding` | `no` | Operators do not need it; turning it off reduces the agent-socket attack surface. |
| `AllowTcpForwarding` | `no` | Same. |
| `X11Forwarding` | `no` | Not needed; disables the X11 protocol. |
| `PermitUserEnvironment` | `no` | Prevents `~/.ssh/environment` from injecting env vars into the session. |

## fail2ban

A second layer: even with key-only auth, fail2ban bans IPs that probe
the SSH port (which still happens — keys cannot be brute-forced, but
banners and timing oracles can leak info). The jail:

- 3 failed attempts within 10 minutes → ban for 1 hour
- 5 failed attempts on nginx auth → ban for 1 hour

Ban actions use UFW (not raw iptables), so a `ufw status` shows the bans.

## Pre-flight checklist (operator)

Before running the hardening script, ensure:

- [ ] You have a non-root user on the host
- [ ] That user has `sudo` access (in `/etc/sudoers` or the `sudo` group)
- [ ] You have added your public key to that user's `~/.ssh/authorized_keys`
- [ ] You can `ssh user@host` from your local machine and get a shell

If you were SSHed in as root over a password, you have already lost access
once the script runs (root login is disabled). Have a console/Out-of-Band
recovery plan ready (e.g. provider's "VNC into the VM" feature).

## Key rotation

To rotate an operator's key:

1. Add the new public key to the user's `~/.ssh/authorized_keys` (sshd
   accepts multiple keys; the old one is removed in step 3).
2. Test the new key from the operator's machine: `ssh -i new_key user@host`.
3. Remove the old key from `~/.ssh/authorized_keys`.
4. The operator's `known_hosts` may need an update if the host key rotated.

## Host key rotation (rare)

If the host key has been compromised (e.g. a hypervisor snapshot was
restored), regenerate it:

```bash
sudo rm /etc/ssh/ssh_host_*
sudo ssh-keygen -A
sudo systemctl restart ssh
```

Operators will get a "host key verification failed" warning on their
next login. After they confirm the new fingerprint out-of-band, the old
entry in `~/.ssh/known_hosts` can be removed.

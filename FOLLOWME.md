# 🚀 Deploy Pharmy on a VPS — Follow Me

This guide is for **absolute beginners**. Every single command is here.
Just copy, paste, and press Enter. If something goes wrong, the error
message will tell me what happened — send it to me and I'll fix it.

---

## Before we start — what you need

| Thing | Example | Where to get it |
|-------|---------|-----------------|
| A VPS (server) | A small Linux machine in the cloud | Contabo, Hetzner, DigitalOcean, OVH (cheapest: ~€4-8/month) |
| A domain name | `pharmy.com` or `app.pharmy.com` | Namecheap, OVH, GoDaddy, Cloudflare |
| Your VPS IP address | Something like `123.456.78.90` | Your VPS provider's dashboard |
| An email address | `you@gmail.com` | Free — Gmail, Outlook, etc. |

> **After buying your VPS**, your provider will email you the **IP address**
> and **root password**. Keep that email open.

> **After buying your domain**, go to your domain provider's website and
> create an **A record** pointing `app.pharmy.com` to your VPS IP.
> (Google "how to add A record in [your domain provider]" — it takes 2 minutes.)

---

## Part 0 — What are we building?

Think of your VPS as a **brand new empty apartment**:

1. We install the **plumbing** (Docker — the program that runs apps)
2. We move the **furniture in** (the Pharmy app files)
3. We **lock the doors** (firewall — block hackers)
4. We **turn on the electricity** (SSL certificate — the green padlock)
5. We **switch on the lights** (start the app)

Each command below is one action. Just **copy, paste, press Enter**.

---

## Part 1 — Open the connection to your VPS

### On Windows

1. Open **PowerShell** (press `Windows key`, type `powershell`, press Enter)
2. Type this and press Enter:

```powershell
ssh root@<YOUR_VPS_IP>
```

Replace `<YOUR_VPS_IP>` with the real IP from your provider
(e.g. `ssh root@123.456.78.90`).

3. It will ask: *"Are you sure you want to continue connecting?"*
   Type `yes` and press Enter.
4. It will ask for a **password**. Type the root password from your provider's email.
   (The screen will NOT show dots or stars — that's normal. Just type and press Enter.)

> **If you see `command not found`**: You need to enable "OpenSSH Client"
> in Windows Settings → Apps → Optional Features → Add a feature →
> search "OpenSSH Client" → Install. Then try again.

### On Mac

1. Open **Terminal** (press `Cmd+Space`, type `terminal`, press Enter)
2. Same command:

```bash
ssh root@<YOUR_VPS_IP>
```

---

## Part 2 — Create a normal user (safer than root)

Now you're inside your VPS. You'll see a welcome message and a prompt
ending with `#`.

**Step 2.1 — Create the user**

Copy-paste this:

```bash
adduser deploy
```

You'll see questions:
- **Enter new UNIX password** — type a password you'll remember (save it!)
- **Retype new UNIX password** — type it again
- **Full Name** — just press Enter (skip)
- **Room Number, Work Phone, Home Phone** — just press Enter for all
- **Is the information correct?** — type `Y` and press Enter

**Step 2.2 — Give this user admin powers**

```bash
usermod -aG sudo deploy
```

**Step 2.3 — Set up the key-based login (so you don't type a password every time)**

```bash
mkdir -p /home/deploy/.ssh
chmod 700 /home/deploy/.ssh
touch /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
```

Now we need to add your computer's "key" so the VPS recognises you.

On **your local computer** (not the VPS), open a **new** terminal/PowerShell window.

**If you have an existing SSH key** (you used GitHub before), run:

```bash
cat ~/.ssh/id_rsa.pub
```

If that file doesn't exist, run this to create one:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/vps_key -N ""
```

Then:

```bash
cat ~/.ssh/vps_key.pub
```

Copy the output — it starts with `ssh-ed25519` or `ssh-rsa`.

**Now go BACK to the VPS terminal** and paste it in:

```bash
echo "YOUR-COPIED-KEY-HERE" >> /home/deploy/.ssh/authorized_keys
```

Replace `YOUR-COPIED-KEY-HERE` with the key you copied. Example:

```bash
echo "ssh-ed25519 AAAAC3...abc123 deploy@mycomputer" >> /home/deploy/.ssh/authorized_keys
```

**Step 2.4 — Test the new user**

Open a **fresh terminal** on your local computer (don't close the VPS one yet!):

```bash
ssh deploy@<YOUR_VPS_IP>
```

If it logs in without asking for a password — **perfect!**

If it asks for a password — the key didn't work. Try:

```bash
ssh -i ~/.ssh/vps_key deploy@<YOUR_VPS_IP>
```

(Using the key file we created earlier.)

Now test that this user has admin access:

```bash
sudo whoami
```

It should print `root`.

If everything works, you can close the root terminal (type `exit` twice).

---

## Part 3 — Install Docker

**Step 3.1 — Update the package list**

```bash
sudo apt update -y
```

**Step 3.2 — Install Docker**

```bash
curl -fsSL https://get.docker.com | sh
```

This will print lots of text and take about 30 seconds. Let it finish.

**Step 3.3 — Allow your user to use Docker**

```bash
sudo usermod -aG docker deploy
```

**Step 3.4 — Apply the change**

Log out and back in:

```bash
exit
```

Then connect again:

```bash
ssh deploy@<YOUR_VPS_IP>
```

(Or `ssh -i ~/.ssh/vps_key deploy@<YOUR_VPS_IP>` if using the key file.)

**Step 3.5 — Verify Docker works**

```bash
docker --version
```

You should see: `Docker version 27.x.x`.

```bash
docker compose version
```

You should see: `Docker Compose version v2.x.x`.

---

## Part 4 — Get the app files onto the VPS

**On your VPS** (the same terminal), run this to create a folder:

```bash
sudo mkdir -p /opt/pharmy
sudo chown deploy:deploy /opt/pharmy
```

Now you need to copy the project files from your **local computer** to the VPS.

**On your LOCAL computer** (new terminal), run:

```bash
scp -r /path/to/pharmy/* deploy@<YOUR_VPS_IP>:/opt/pharmy/
```

Replace `/path/to/pharmy/` with the **actual folder path** where this
project is saved on your computer.

> **Don't know the path?** On your local computer, go to the `pharmy`
> folder. Run `pwd` (Mac/Linux) or `pwd` in PowerShell — it prints the
> full path. Use that.

This will copy all files. It may take a minute.

**Verify the files are there:**

```bash
ls /opt/pharmy/
```

You should see folders like `backend`, `frontend`, `infra`, `docs`, etc.

---

## Part 5 — Configure the app (environment variables)

**Step 5.1 — Go to the folder**

```bash
cd /opt/pharmy
```

**Step 5.2 — Create the production config file**

```bash
cp .env.production.example .env.production
```

**Step 5.3 — Edit it**

```bash
nano .env.production
```

> If you get `nano: command not found`, run this first:
> `sudo apt install nano -y`

Now you're in a text editor. Use the **arrow keys** to move the cursor.

**Find these lines and change them:**

| Line | Change to |
|------|-----------|
| `PUBLIC_DOMAIN=app.example.com` | `PUBLIC_DOMAIN=app.yourdomain.com` |
| `API_DOMAIN=api.example.com` | `API_DOMAIN=api.yourdomain.com` |
| `LETSENCRYPT_EMAIL=ops@example.com` | `LETSENCRYPT_EMAIL=you@email.com` |
| `TRUSTED_HOSTS=app.example.com,api.example.com` | `TRUSTED_HOSTS=app.yourdomain.com,api.yourdomain.com` |
| `FRONTEND_URL=https://app.example.com` | `FRONTEND_URL=https://app.yourdomain.com` |

Replace `yourdomain.com` with your actual domain. If you don't have a
separate API domain, just use the same one for both.

**To save and exit:**
1. Press `Ctrl + X`
2. Press `Y` (for Yes)
3. Press `Enter`

---

## Part 6 — Create the secret passwords

**Step 6.1 — Create the secrets file**

```bash
cp .env.secrets.example .env.secrets
```

**Step 6.2 — Open it**

```bash
nano .env.secrets
```

You see lines like:
```
POSTGRES_PASSWORD=
REDIS_PASSWORD=
JWT_SECRET_KEY=
```

**We need to fill these with random passwords.**

On your **local computer**, open a terminal and run this command **3 times**:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Each time it prints a long random string. Copy it and paste it into the
VPS file, one per line.

Example result:
```
POSTGRES_PASSWORD=4x7Q...abc123
REDIS_PASSWORD=9k2L...xyz789
JWT_SECRET_KEY=r3tW...def456
```

**Save and exit:** `Ctrl+X`, then `Y`, then `Enter`.

**Step 6.3 — Turn passwords into secret files**

```bash
./infra/scripts/init-secrets.sh
```

You should see:
```
[init-secrets] wrote infra/secrets/postgres_password.txt (mode 600)
[init-secrets] wrote infra/secrets/redis_password.txt (mode 600)
[init-secrets] wrote infra/secrets/jwt_secret.txt (mode 600)
[init-secrets] wrote infra/secrets/pgpass.txt (mode 600)
[init-secrets] done.
```

---

## Part 7 — Secure the server (firewall)

**Step 7.1 — Run the hardening script**

```bash
sudo ./infra/scripts/harden-host.sh
```

This takes about 1 minute. It will:
- Install UFW (firewall)
- Open only ports 22 (SSH), 80 (HTTP), 443 (HTTPS)
- Close everything else
- Install fail2ban (blocks attackers who try to guess passwords)
- Disable root login (you use `deploy` user now)
- Disable password login (you use a key now)

**Step 7.2 — Test that you can still connect**

Open a **new terminal** on your local computer:

```bash
ssh deploy@<YOUR_VPS_IP>
```

If this works — **great!** If it doesn't, the script did something wrong
and we need to fix it. Show me the error.

> **WARNING:** If you were logged in as root with a password, the
> hardening script will lock you out once you close the root session.
> **Make sure you can log in as `deploy` with your key before
> closing the root terminal!**

---

## Part 8 — Get the SSL certificate (free HTTPS)

**Step 8.1 — Before you run this**

Make sure your domain's DNS is ready. Check it from your local computer:

```bash
ping app.yourdomain.com
```

(Replace with your domain.)

It should show your VPS IP address. If it shows a different IP or says
"could not find host", wait 10-30 minutes — DNS takes time to spread.

**Step 8.2 — Generate the SSL certificate**

```bash
sudo ./infra/scripts/init-letsencrypt.sh you@email.com
```

Replace `you@email.com` with your actual email.

You'll be asked to agree to the Let's Encrypt terms. Type `Y` and press Enter.

If it works, you'll see:
```
Successfully received certificate.
```

This means your site is now HTTPS-ready!

---

## Part 9 — Start the app

**Step 9.1 — Pull the pre-built images**

```bash
docker compose -f docker-compose.production.yml pull
```

This downloads the app from the internet. It might take a minute.

**Step 9.2 — Start everything**

```bash
docker compose -f docker-compose.production.yml up -d
```

**What this does:** Starts all the services in the background:
- `postgres` — the database
- `redis` — the cache
- `backend` — the API (FastAPI)
- `frontend` — the website (nginx)
- `backup` — automatic daily backups
- `certbot` — automatic SSL renewal

**Step 9.3 — Wait for it to be ready**

```bash
./infra/scripts/wait-for-healthy.sh backend 120
./infra/scripts/wait-for-healthy.sh frontend 60
```

You'll see:
```
[wait] backend is starting (2s)
[wait] backend is healthy (15s)
[wait] frontend is healthy (8s)
```

---

## Part 10 — Test that everything works

**Step 10.1 — Test the API**

```bash
curl http://127.0.0.1:8000/health/ready
```

You should see:
```json
{"status":"ok","checks":{"database":"ok","migrations":"ok","scheduler":"ok"}}
```

**Step 10.2 — Test the public website**

Open your browser and visit:

```
https://app.yourdomain.com
```

(Replace with your domain.)

You should see the Pharmy website! If you see "Not Secure" or a
warning, wait a minute and refresh — the SSL certificate might still
be loading.

---

## Part 11 — Create the admin account

```bash
docker compose -f docker-compose.production.yml exec backend \
  python scripts/create_admin.py \
  --phone 0990000999 \
  --password "$(openssl rand -base64 16)" \
  --name "Platform Admin"
```

This will print something like:
```
Admin user created:
  Phone: 0990000999
  Password: aB3x...random...
  Name: Platform Admin
```

**COPY THE PASSWORD!** Save it somewhere safe! You'll need it to log in.

---

## 🎉 You're done!

Your app is live at: **`https://app.yourdomain.com`**

Log in with:
- **Phone:** `0990000999`
- **Password:** (the one from the admin creation command above)

---

## Common problems and how to fix them

### Problem: "I can't connect to the VPS"

```bash
ping <YOUR_VPS_IP>
```

If it says "Request timed out", your VPS provider might have blocked
something. Check their dashboard for a Firewall tab and allow port 22.

### Problem: "The app doesn't start"

Check the logs:

```bash
docker compose -f docker-compose.production.yml logs backend
```

The last 20 lines usually tell you what's wrong. Send me that output.

### Problem: "I see a blank white page"

The frontend might not have built correctly. Check:

```bash
docker compose -f docker-compose.production.yml logs frontend
```

### Problem: "502 Bad Gateway"

nginx can't reach the backend. Check:

```bash
docker compose -f docker-compose.production.yml ps
```

Make sure `backend` shows `healthy`.

### Problem: "My domain doesn't work"

Check DNS:

```bash
ping app.yourdomain.com
```

Does it show your VPS IP? If not, your A record is wrong or hasn't
propagated yet (can take up to 24 hours, but usually 5-30 minutes).

### Problem: "SSL certificate failed"

```bash
docker compose -f docker-compose.production.yml logs certbot
```

Common cause: your domain DNS hasn't propagated yet. Wait and retry
the `init-letsencrypt.sh` script.

---

## Daily commands — quick reference

| What you want to do | Command |
|---------------------|---------|
| **See if the app is running** | `docker compose -f docker-compose.production.yml ps` |
| **See the app's logs** | `docker compose -f docker-compose.production.yml logs -f --tail=50` |
| **Restart the backend** | `docker compose -f docker-compose.production.yml restart backend` |
| **Stop everything** | `docker compose -f docker-compose.production.yml down` |
| **Start everything** | `docker compose -f docker-compose.production.yml up -d` |
| **Update the app** | `cd /opt/pharmy && git pull && docker compose -f docker-compose.production.yml up -d --build` |
| **Run a backup right now** | `docker compose -f docker-compose.production.yml exec backup /usr/local/bin/backup-cron.sh` |
| **Check health** | `curl http://127.0.0.1:8000/health/ready` |
| **Restore from backup** | `sudo ./infra/scripts/disaster-recovery.sh` |

---

## How it all works — simple diagram

```
┌────────────────────────────────────────────────────────────┐
│                    Your VPS                                │
│                                                            │
│   User's Browser ──► nginx (port 443, HTTPS)              │
│                            │                               │
│                            ▼                               │
│                     FastAPI (the app)                      │
│                       │         │                          │
│                ┌──────▼──┐  ┌───▼────────┐                │
│                │PostgreSQL│  │   Redis    │                │
│                │(database)│  │  (cache)   │                │
│                └──────────┘  └────────────┘                │
│                                                            │
│   All run inside Docker containers                         │
│   Only nginx talks to the internet (ports 80 + 443)        │
└────────────────────────────────────────────────────────────┘
```

---

## If you get stuck

**Just tell me:**

1. What step number you're on
2. What command you ran
3. What the error message says (copy-paste it)

I'll tell you exactly what to do next.

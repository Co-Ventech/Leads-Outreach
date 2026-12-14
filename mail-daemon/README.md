# Mail daemon

Standalone Node.js service that sends queued email and polls inboxes for
replies. Two transports:

- **SMTP** (nodemailer) — used for the Gmail mailbox with a Google **App
  Password**. Works on any host that allows outbound 465/587 (DigitalOcean
  does).
- **Hostinger Mail API** (HTTPS) — used for the Hostinger mailbox.

Credentials are read from the deployed Worker (`/api/internal/mail-config`), so
the Worker's Cloudflare secrets are the single source of truth. Environment
variables here are only a fallback when the Worker is unreachable.

The Worker and the D1 database stay on Cloudflare. **Only this daemon runs on
the DigitalOcean droplet** — it is a long-running process, it does not serve
HTTP and must not be given a public port.

## DigitalOcean droplet deployment

1. **Droplet**: Ubuntu 22.04/24.04, 1 GB RAM is plenty. Node.js >= 20
   (`curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs`).

2. **Code**: clone the repo onto the droplet and install dependencies.

   ```bash
   git clone <repo-url> /opt/leads-outreach
   cd /opt/leads-outreach
   npm ci --prefix mail-daemon
   ```

3. **Environment**: create `/opt/leads-outreach/.env` (the daemon loads the
   repo-root `.env`) or use a systemd `EnvironmentFile`. Minimum values:

   | Variable | Purpose |
   | --- | --- |
   | `WORKER_API_URL` | Deployed worker URL, e.g. `https://coventech-leads-worker.hrm-payroll-app.workers.dev` |
   | `PUBLIC_WORKER_URL` | Same public URL, used for the tracking pixel |
   | `INTERNAL_WORKER_KEY` | Must match the worker secret |
   | `POLL_INTERVAL_MS` | Outbound poll interval (default 120000). Keep it slow: each poll reads D1. |
   | `CONFIG_REFRESH_MS` | Worker config refresh interval (default 300000) |
   | `HOSTINGER_POLL_MS` | Hostinger reply poll interval (default 60000) |
   | `MIN_SEND_DELAY_MS`, `MAX_SEND_DELAY_MS` | Per-send jitter (default 60000–120000) |

   SMTP/IMAP values normally come from the Worker secrets (see below), so they
   are optional here. They are used only if `/mail-config` is unreachable.

4. **Run it as a service** (systemd recommended; `pm2` works too). Create
   `/etc/systemd/system/mail-daemon.service`:

   ```ini
   [Unit]
   Description=Co-Ventech mail daemon
   After=network-online.target
   Wants=network-online.target

   [Service]
   Type=simple
   WorkingDirectory=/opt/leads-outreach
   EnvironmentFile=/opt/leads-outreach/.env
   ExecStart=/usr/bin/node mail-daemon/src/index.js
   Restart=always
   RestartSec=5
   User=www-data

   [Install]
   WantedBy=multi-user.target
   ```

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now mail-daemon
   sudo journalctl -u mail-daemon -f
   ```

   DigitalOcean blocks outbound port **25** for new accounts, but **465, 587
   and 993 are open**. Do not change the firewall to block them.

## Gmail SMTP with an app password (one-time)

The Gmail mailbox sends over `smtp.gmail.com` using a Google App Password.
This requires:

1. The mailbox (`zubair@co-ventech.com`) has **2-Step Verification enabled**.
2. The Google Workspace admin allows app passwords (some domains disable them).
3. Create one at <https://myaccount.google.com/apppasswords> — Google shows a
   16-character password. Use that as `SMTP_PASS`; do **not** use the account
   password.

Store the credentials as **Worker secrets** (never in D1):

```bash
npx wrangler secret put SMTP_HOST       # smtp.gmail.com
npx wrangler secret put SMTP_PORT       # 465
npx wrangler secret put SMTP_SECURE     # true
npx wrangler secret put SMTP_USER       # zubair@co-ventech.com
npx wrangler secret put SMTP_PASS       # 16-char app password
npx wrangler secret put SMTP_FROM_NAME  # Zubair
npx wrangler secret put SMTP_FROM_EMAIL # zubair@co-ventech.com
```

Reply polling needs IMAP as well:

```bash
npx wrangler secret put IMAP_HOST       # imap.gmail.com
npx wrangler secret put IMAP_PORT       # 993
npx wrangler secret put IMAP_SECURE     # true
npx wrangler secret put IMAP_USER       # zubair@co-ventech.com
npx wrangler secret put IMAP_PASS       # same 16-char app password
```

Then in D1 set the Gmail sender account to `provider = 'SMTP'`, `active = 1`,
and set the per-account caps so they sum to the intended daily total:

```sql
UPDATE sender_accounts
   SET provider = 'SMTP', active = 1, last_error = NULL, updated_at = datetime('now')
 WHERE id = 'gmail';
```

### Notes

- Port 465 means `SMTP_SECURE=true` (implicit TLS). If you prefer 587, set
  `SMTP_SECURE=false` for STARTTLS.
- Gmail enforces per-account sending limits, but 15/day is far below them.
- `verify_requested` in `sender_accounts` triggers an immediate re-check; the
  result is written to `last_verified_at` / `last_error`.
- Replies are matched to the outbound message and posted to the Worker; a
  message is marked read only when the Worker matches it.
- A failed send does not abort the batch, and messages stuck in `SENDING` are
  requeued by the Worker after 30 minutes.

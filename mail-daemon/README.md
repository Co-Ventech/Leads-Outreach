# Mail daemon

Standalone Node.js service that sends queued email and polls inboxes for
replies. Two transports:

- **Gmail API** (HTTPS) — used for the Gmail mailbox. SMTP cannot be used on
  Railway because outbound SMTP ports (25/465/587) are blocked.
- **Hostinger Mail API** (HTTPS) — used for the Hostinger mailbox.

Credentials are read from the deployed Worker (`/api/internal/mail-config`), so
the Worker's Cloudflare secrets are the single source of truth. Environment
variables here are only a fallback when the Worker is unreachable.

## Railway

Deploy from the repository root. `railway.json` runs:

- build: `npm --prefix mail-daemon ci`
- start: `npm --prefix mail-daemon start`

Set these environment variables in Railway:

| Variable | Purpose |
| --- | --- |
| `WORKER_API_URL` | Deployed worker URL, e.g. `https://coventech-leads-worker.hrm-payroll-app.workers.dev` |
| `PUBLIC_WORKER_URL` | Same public URL, used for the tracking pixel |
| `INTERNAL_WORKER_KEY` | Must match the worker secret |
| `POLL_INTERVAL_MS` | Outbound poll interval (default 5000) |
| `HOSTINGER_POLL_MS` | Hostinger reply poll interval (default 60000) |
| `GMAIL_POLL_MS` | Gmail reply poll interval (default 60000) |
| `MIN_SEND_DELAY_MS`, `MAX_SEND_DELAY_MS` | Per-send jitter (default 60000–120000) |

The daemon does not serve HTTP; it is a long-running process. Railway must keep
one instance running and must not attach a health check or public port.

## Gmail API setup (one-time)

The Gmail mailbox is sent through the Gmail REST API, which needs OAuth
credentials in the **Worker**:

1. Google Cloud Console → create or pick a project → **Enable the Gmail API**.
2. **OAuth consent screen** → External → add the mailbox address as a test user
   (while the app is in Testing).
3. **Credentials** → Create credentials → OAuth client ID → **Desktop app**.
4. Run the helper on your own machine:

   ```bash
   node mail-daemon/scripts/gmail-auth.mjs <CLIENT_ID> <CLIENT_SECRET>
   ```

   Sign in as the mailbox owner and approve `gmail.modify`. The script prints a
   refresh token.

5. Store the values as Worker secrets:

   ```bash
   npx wrangler secret put GMAIL_CLIENT_ID
   npx wrangler secret put GMAIL_CLIENT_SECRET
   npx wrangler secret put GMAIL_REFRESH_TOKEN
   ```

6. In D1, set the Gmail sender account to `provider = 'GMAIL_API'` and
   `active = 1`. Keep the per-account caps summing to the intended daily total.

Scopes used: `https://www.googleapis.com/auth/gmail.modify` (send + read +
label changes). Replies are polled every `GMAIL_POLL_MS`; a message is marked
read only when the Worker matches it to an outbound email.

### Notes

- The Gmail API has per-user sending quotas far above the 15/day cap.
- `verify_requested` in `sender_accounts` triggers an immediate re-check; the
  result is written to `last_verified_at` / `last_error`.
- A failed send no longer aborts the batch, and messages stuck in `SENDING`
  are requeued by the Worker after 30 minutes.

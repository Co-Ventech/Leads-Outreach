# Mail daemon

Standalone Node.js service that sends queued email through Gmail SMTP and the
Hostinger Mail API, and polls both inboxes for replies.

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
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | Gmail SMTP |
| `SMTP_FROM_NAME`, `SMTP_FROM_EMAIL` | Gmail sender identity |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_SECURE`, `IMAP_USER`, `IMAP_PASS` | Gmail IMAP |
| `HOSTINGER_MAIL_API_TOKEN` | Hostinger Agentic Mail API token |
| `HOSTINGER_MAILBOX_RESOURCE_ID` | Hostinger mailbox resource ID |
| `HOSTINGER_FROM_EMAIL`, `HOSTINGER_FROM_NAME` | Hostinger sender identity |
| `POLL_INTERVAL_MS` | SMTP poll interval (default 5000) |
| `HOSTINGER_POLL_MS` | Hostinger reply poll interval (default 60000) |
| `MIN_SEND_DELAY_MS`, `MAX_SEND_DELAY_MS` | Per-send jitter (default 60000–120000) |

The daemon does not serve HTTP; it is a long-running process. Railway must keep
one instance running.

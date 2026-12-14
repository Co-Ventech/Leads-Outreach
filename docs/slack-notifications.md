# Slack reply notifications

The CRM posts a Slack message when a lead replies to any outbound email, from
any connected inbox (Gmail via IMAP, Hostinger via its API). Replies are
detected by the existing mail daemon and already flow through
`POST /api/internal/inbound-reply`; the worker hooks Slack there, so no extra
polling is needed.

## What you configure manually (one-time)

### 1. Create the Slack app

1. Open <https://api.slack.com/apps> → **Create New App** → **From scratch**.
2. Pick your workspace.
3. **OAuth & Permissions** → **Scopes → Bot Token Scopes**, add:
   - `chat:write`
   - `channels:read`
4. **Install App** → **Install to Workspace** → approve.
5. Copy the **Bot User OAuth Token** (`xoxb-…`).

### 2. Invite the bot to the channel

In the Slack channel you want notifications in:

```
/invite @YourAppName
```

Public channels only (per the chosen scope). Private channels would also need
`groups:read` and the bot invited there.

### 3. Connect it in the CRM

1. Settings → **Slack** tab.
2. Paste the `xoxb-…` token → **Save & list channels**.
3. Pick the channel in the dropdown.
4. Tick **Enable reply notifications**.
5. Click **Send test notification** to confirm.

The token is stored in D1 like `smtp_pass`: masked in every API response and
never returned to the browser.

## Behaviour

- **Trigger:** every matched inbound reply (including opt-outs). One Slack
  message per inbound email; a re-poll of the same email is deduped by
  `slack_notifications.message_id`.
- **Content:** lead name, lead email, receiving inbox, subject, reply text
  (quoted history stripped, truncated at 2,500 chars), timestamp, and an
  **Open in CRM** button (`/?company=<id>` opens the lead profile).
- **Retries:** delivered through the `coventech-notifications` Cloudflare
  Queue. Failed posts retry with exponential backoff up to 5 attempts, then
  move to `failed`. A 10-minute sweep re-enqueues rows that were never queued.
- **Status:** the Slack tab shows the last notification status/error/attempts.

## Infra (already applied)

- Migration `0010_slack_notifications.sql` — `slack_notifications` table.
- Queue `coventech-notifications` (free tier, 24 h retention).
- `wrangler.toml` bindings `NOTIFICATION_QUEUE` (producer + consumer).
- Worker routes under `/api/slack` (`status`, `channels`, `settings`, `test`).

## Debugging

- Check the Slack tab status line, then `wrangler tail` for `[Slack]` logs.
- Common Slack errors: `not_in_channel` (invite the bot), `invalid_auth`
  (rotated/incorrect token), `channel_not_found` (bot not in that channel).
- Query delivery rows:

  ```sql
  SELECT message_id, status, attempts, last_error, sent_at
    FROM slack_notifications
   ORDER BY created_at DESC
   LIMIT 20;
  ```

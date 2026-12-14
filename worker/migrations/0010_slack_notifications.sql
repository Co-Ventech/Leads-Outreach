-- 0010: Slack reply notifications.
-- One row per inbound reply; UNIQUE(message_id) is the duplicate guard, and the
-- status/attempts columns drive delivery and retry reporting.

CREATE TABLE IF NOT EXISTS slack_notifications (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL UNIQUE,
  channel_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  slack_ts TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_slack_notifications_status
  ON slack_notifications(status, updated_at);

-- 0007: add FU_3D to the message step constraint.
-- SQLite cannot alter a CHECK constraint, so rebuild the table in place.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS messages_new (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL DEFAULT 1,
  channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'LINKEDIN', 'SMS')),
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  step TEXT NOT NULL CHECK (step IN ('INITIAL', 'FU_3D', 'FU_7D', 'FU_14D', 'FU_21D', 'CUSTOM', 'REPLY')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'QUEUED', 'SENDING', 'SENT', 'OPENED', 'REPLIED', 'SKIPPED_MISSING_DATA')),
  subject TEXT,
  body TEXT NOT NULL,
  secondary_body TEXT,
  custom_prompt_used TEXT,
  smtp_message_id TEXT UNIQUE,
  scheduled_send_at TEXT,
  claimed_at TEXT,
  open_count INTEGER NOT NULL DEFAULT 0,
  last_opened_at TEXT,
  sent_at TEXT,
  replied_at TEXT,
  read_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO messages_new (
  id, company_id, contact_id, cycle_number, channel, direction, step, status,
  subject, body, secondary_body, custom_prompt_used, smtp_message_id,
  scheduled_send_at, claimed_at, open_count, last_opened_at, sent_at,
  replied_at, read_at, cancelled_at, created_at
)
SELECT
  id, company_id, contact_id, cycle_number, channel, direction, step, status,
  subject, body, secondary_body, custom_prompt_used, smtp_message_id,
  scheduled_send_at, claimed_at, open_count, last_opened_at, sent_at,
  replied_at, read_at, cancelled_at, created_at
FROM messages;

DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;

CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(company_id, contact_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_messages_queue ON messages(status, scheduled_send_at);
CREATE INDEX IF NOT EXISTS idx_messages_inbound_unread ON messages(direction, read_at, replied_at);
CREATE INDEX IF NOT EXISTS idx_messages_pending_thread ON messages(contact_id, channel, direction, status, cancelled_at);

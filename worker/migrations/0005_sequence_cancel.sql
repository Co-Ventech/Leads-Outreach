-- Migration 0005: cancel pending follow-ups when a lead replies or opts out
ALTER TABLE messages ADD COLUMN cancelled_at TEXT;

CREATE INDEX IF NOT EXISTS idx_messages_pending_thread
  ON messages(contact_id, channel, direction, status, cancelled_at);

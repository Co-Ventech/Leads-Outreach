-- 0011: indexes for the hot daemon/notification queries.
-- The mail daemon polls constantly; without these, date filters and status
-- checks scan the whole messages table and burn the free-tier row-read quota.

CREATE INDEX IF NOT EXISTS idx_messages_outbound_sent
  ON messages(direction, channel, sent_at);

CREATE INDEX IF NOT EXISTS idx_messages_outbound_queue
  ON messages(direction, channel, status, scheduled_send_at);

CREATE INDEX IF NOT EXISTS idx_messages_status_claimed
  ON messages(status, claimed_at);

CREATE INDEX IF NOT EXISTS idx_messages_sender_status
  ON messages(sender_account_id, status);

CREATE INDEX IF NOT EXISTS idx_messages_inbound_read
  ON messages(direction, read_at);

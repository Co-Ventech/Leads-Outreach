-- Migration 0002: Reply Notifications read tracking
ALTER TABLE messages ADD COLUMN read_at TEXT;
CREATE INDEX IF NOT EXISTS idx_messages_inbound_unread ON messages(direction, read_at, replied_at);

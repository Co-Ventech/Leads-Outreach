-- Bounce (DSN) detection and lead parking

ALTER TABLE companies ADD COLUMN parked_at TEXT;
ALTER TABLE companies ADD COLUMN park_reason TEXT;

ALTER TABLE messages ADD COLUMN is_bounce INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_messages_inbound_bounce ON messages(company_id, direction, is_bounce, created_at);

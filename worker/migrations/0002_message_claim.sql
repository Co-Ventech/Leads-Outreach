-- Migration 0002: claim/lock timestamp for atomic outbound dispatch.
-- Status remains QUEUED while a daemon holds the row; claimed_at prevents
-- another daemon/poll from selecting it.
ALTER TABLE messages ADD COLUMN claimed_at TEXT;

-- 0008: multi-sender accounts and per-message sender assignment.

CREATE TABLE IF NOT EXISTS sender_accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('SMTP', 'HOSTINGER_API')),
  from_email TEXT NOT NULL,
  from_name TEXT,
  daily_cap INTEGER NOT NULL DEFAULT 15,
  active INTEGER NOT NULL DEFAULT 1,
  last_verified_at TEXT,
  last_error TEXT,
  verify_requested INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE messages ADD COLUMN sender_account_id TEXT;

INSERT OR IGNORE INTO sender_accounts
  (id, label, provider, from_email, from_name, daily_cap, active)
VALUES
  ('gmail', 'Zubair — Gmail', 'SMTP', 'zubair@co-ventech.com', 'Zubair', 15, 1),
  ('hostinger', 'Brendon — Hostinger', 'HOSTINGER_API', 'brendon.cadell@co-ventech.us', 'Brendon Cadell', 15, 1);

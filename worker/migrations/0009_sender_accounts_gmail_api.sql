-- 0009: allow the Gmail API provider (HTTPS) alongside SMTP and Hostinger.
-- SQLite cannot alter a CHECK constraint, so rebuild the table in place.

PRAGMA foreign_keys = OFF;

CREATE TABLE sender_accounts_new (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('SMTP', 'HOSTINGER_API', 'GMAIL_API')),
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

INSERT INTO sender_accounts_new
  (id, label, provider, from_email, from_name, daily_cap, active,
   last_verified_at, last_error, verify_requested, created_at, updated_at)
SELECT
  id, label, provider, from_email, from_name, daily_cap, active,
  last_verified_at, last_error, verify_requested, created_at, updated_at
FROM sender_accounts;

DROP TABLE sender_accounts;
ALTER TABLE sender_accounts_new RENAME TO sender_accounts;

PRAGMA foreign_keys = ON;

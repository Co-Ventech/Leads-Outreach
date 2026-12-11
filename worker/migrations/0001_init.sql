-- Migration 0001: Co-Ventech D1 Schema
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  website TEXT,
  sector TEXT NOT NULL,
  sub_sector TEXT,
  location_raw TEXT,
  region_bucket TEXT NOT NULL DEFAULT 'UNCLASSIFIED',
  company_phone TEXT,
  tier TEXT,
  signal_or_why TEXT,
  angle TEXT,
  arabic_name TEXT,
  custom_context TEXT NOT NULL DEFAULT '{}',
  pipeline_stage TEXT NOT NULL DEFAULT 'NEW_LEADS',
  current_cycle INTEGER NOT NULL DEFAULT 1,
  pip_note TEXT,
  closed_outcome TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_companies_website ON companies(website);
CREATE INDEX IF NOT EXISTS idx_companies_name ON companies(company_name);
CREATE INDEX IF NOT EXISTS idx_companies_stage ON companies(pipeline_stage);
CREATE INDEX IF NOT EXISTS idx_companies_region ON companies(region_bucket);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  persona_slot INTEGER NOT NULL CHECK (persona_slot >= 1),
  persona_label TEXT,
  full_name TEXT,
  role_title TEXT,
  email TEXT,
  linkedin_url TEXT,
  personal_phone TEXT,
  has_email INTEGER NOT NULL DEFAULT 0,
  has_linkedin INTEGER NOT NULL DEFAULT 0,
  has_personal_phone INTEGER NOT NULL DEFAULT 0,
  UNIQUE (company_id, persona_slot)
);

CREATE TABLE IF NOT EXISTS messages (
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
  open_count INTEGER NOT NULL DEFAULT 0,
  last_opened_at TEXT,
  sent_at TEXT,
  replied_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(company_id, contact_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_messages_queue ON messages(status, scheduled_send_at);

CREATE TABLE IF NOT EXISTS message_events (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('OPENED', 'APPLE_PROXY_PREFETCH', 'REPLIED')),
  ip_address TEXT,
  user_agent TEXT,
  raw_payload TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

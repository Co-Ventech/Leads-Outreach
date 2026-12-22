-- LSA Initial Email A/B/C Testing schema

ALTER TABLE companies ADD COLUMN lead_type TEXT NOT NULL DEFAULT 'GENERAL';

UPDATE companies
SET lead_type = 'LSA'
WHERE lead_source = 'LSA' OR COALESCE(is_flat_lead, 0) = 1;

CREATE INDEX IF NOT EXISTS idx_companies_lead_type ON companies(lead_type);

CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lead_type TEXT NOT NULL DEFAULT 'LSA',
  scope TEXT NOT NULL DEFAULT 'initial',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  paused_at TEXT,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS experiment_variants (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  template_version TEXT NOT NULL,
  subject_template TEXT NOT NULL,
  body_template TEXT NOT NULL,
  allocation_pct INTEGER NOT NULL DEFAULT 33,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(experiment_id, name)
);

CREATE TABLE IF NOT EXISTS experiment_assignments (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  generation_status TEXT NOT NULL DEFAULT 'PENDING',
  initial_send_status TEXT NOT NULL DEFAULT 'PENDING',
  initial_message_id TEXT,
  initial_sent_at TEXT,
  UNIQUE(experiment_id, lead_id)
);

CREATE INDEX IF NOT EXISTS idx_exp_assignments_exp_var ON experiment_assignments(experiment_id, variant_id);
CREATE INDEX IF NOT EXISTS idx_exp_assignments_lead ON experiment_assignments(lead_id);

ALTER TABLE messages ADD COLUMN experiment_id TEXT;
ALTER TABLE messages ADD COLUMN variant_id TEXT;
ALTER TABLE messages ADD COLUMN template_version TEXT;

CREATE INDEX IF NOT EXISTS idx_messages_experiment ON messages(experiment_id, variant_id);

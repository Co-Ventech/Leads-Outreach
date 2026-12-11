-- 0006: LSA flat leads, per-lead timezone/time, qualification, AI rename.

ALTER TABLE companies ADD COLUMN city TEXT;
ALTER TABLE companies ADD COLUMN state TEXT;
ALTER TABLE companies ADD COLUMN country TEXT;
ALTER TABLE companies ADD COLUMN timezone TEXT;
ALTER TABLE companies ADD COLUMN send_hour_local INTEGER;
ALTER TABLE companies ADD COLUMN send_minute_local INTEGER;
ALTER TABLE companies ADD COLUMN lead_source TEXT NOT NULL DEFAULT 'GENERIC';
ALTER TABLE companies ADD COLUMN is_flat_lead INTEGER NOT NULL DEFAULT 0;
ALTER TABLE companies ADD COLUMN import_order INTEGER;
ALTER TABLE companies ADD COLUMN last_prepared_on TEXT;

ALTER TABLE contacts ADD COLUMN qualification_status TEXT NOT NULL DEFAULT 'Pending';
ALTER TABLE contacts ADD COLUMN qualification_updated_at TEXT;

CREATE INDEX IF NOT EXISTS idx_companies_flat_order ON companies(is_flat_lead, import_order);

-- Copy legacy Gemini-only settings into provider-neutral keys.
INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_gemini_model', value, updated_at FROM app_settings
WHERE key = 'gemini_model'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_gemini_model');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_system_instructions', value, updated_at FROM app_settings
WHERE key = 'gemini_system_instructions'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_system_instructions');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_email_template', value, updated_at FROM app_settings
WHERE key = 'gemini_email_template'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_email_template');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_persona_slot1', value, updated_at FROM app_settings
WHERE key = 'gemini_persona_slot1'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_persona_slot1');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_persona_slot2', value, updated_at FROM app_settings
WHERE key = 'gemini_persona_slot2'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_persona_slot2');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_persona_slot_other', value, updated_at FROM app_settings
WHERE key = 'gemini_persona_slot_other'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_persona_slot_other');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_email_constraints', value, updated_at FROM app_settings
WHERE key = 'gemini_email_constraints'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_email_constraints');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_linkedin_constraints', value, updated_at FROM app_settings
WHERE key = 'gemini_linkedin_constraints'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_linkedin_constraints');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_sms_constraints', value, updated_at FROM app_settings
WHERE key = 'gemini_sms_constraints'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_sms_constraints');

INSERT INTO app_settings (key, value, updated_at)
SELECT 'ai_injected_context_fields', value, updated_at FROM app_settings
WHERE key = 'gemini_injected_context_fields'
  AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'ai_injected_context_fields');

-- 50/day was the old default; move untouched installs to 30.
UPDATE app_settings SET value = '30' WHERE key = 'daily_send_cap' AND value = '50';

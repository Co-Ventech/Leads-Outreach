-- Migration 0004: import completeness / PIP missing-field history.
ALTER TABLE companies ADD COLUMN missing_fields_log TEXT NOT NULL DEFAULT '[]';
ALTER TABLE companies ADD COLUMN import_status TEXT NOT NULL DEFAULT 'COMPLETE';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_EMAIL_TEMPLATE,
  DEFAULT_STEP_TEMPLATES,
  DEFAULT_VARIANT_B_BODY,
  DEFAULT_VARIANT_B_SUBJECT,
  DEFAULT_VARIANT_C_BODY,
  DEFAULT_VARIANT_C_SUBJECT,
} from '../utils/gemini.js';

const DEFAULT_SETTINGS = {
  ai_provider: 'auto',
  ai_deepseek_model: 'deepseek-flash',
  ai_gemini_model: 'gemini-flash-lite-latest',
  deepseek_api_key: '',
  gemini_api_key: '',
  ai_system_instructions:
    'You are a senior B2B outbound strategist at Co-Ventech (software QA, AI engineering, cybersecurity, and product delivery).\nGenerate a cohesive 5-step outreach sequence (INITIAL, FU_3D, FU_7D, FU_14D, FU_21D) for home-service contractors running Google Local Services Ads. Each step follows its own saved template. Only the initial email uses the LSA hook; follow-ups stay short and do not repeat it.',
  ai_email_template: DEFAULT_EMAIL_TEMPLATE,
  calendly_link: 'https://calendly.com/taha-co-ventech/30min',
  ai_template_initial: DEFAULT_STEP_TEMPLATES.INITIAL,
  ai_template_fu_3d: DEFAULT_STEP_TEMPLATES.FU_3D,
  ai_template_fu_7d: DEFAULT_STEP_TEMPLATES.FU_7D,
  ai_template_fu_14d: DEFAULT_STEP_TEMPLATES.FU_14D,
  ai_template_fu_21d: DEFAULT_STEP_TEMPLATES.FU_21D,
  ab_variant_a_subject: '',
  ab_variant_a_body: '',
  ab_variant_b_subject: DEFAULT_VARIANT_B_SUBJECT,
  ab_variant_b_body: DEFAULT_VARIANT_B_BODY,
  ab_variant_c_subject: DEFAULT_VARIANT_C_SUBJECT,
  ab_variant_c_body: DEFAULT_VARIANT_C_BODY,
  ab_daily_per_variant: '10',
  email_sender_name: '',
  send_hour_local: '11',
  send_minute_local: '0',
  send_frequency: 'daily',
  send_weekday: '1',
  send_day_of_month: '1',
  send_window_minutes: '10',
  send_region_timezones: '',
  ai_persona_slot1:
    'Persona Slot 1 (Pain Owner): Focus on operational bottlenecks, QA velocity, engineering delivery risk, or security testing friction.',
  ai_persona_slot2:
    'Persona Slot 2 (Economic Buyer / Decision Maker): Focus on ROI, time-to-market, cost predictability, compliance, and executive SLA outcomes.',
  ai_persona_slot_other:
    'Persona Slot {{slot}} ({{persona_label}}): Tailor messaging specifically to their title ({{role_title}}) and cross-functional impact.',
  ai_email_constraints:
    'Concise B2B subject line (<60 chars) + personalized body (<150 words) referencing signal/angle/context.',
  ai_linkedin_constraints:
    '"connection_note" MUST be <= 280 characters (no fluff). "post_accept_dm" is a conversational follow-up DM (<90 words).',
  ai_sms_constraints: 'Direct, respectful mobile/WhatsApp message (<45 words).',
  ai_injected_context_fields: JSON.stringify([
    'company_name',
    'arabic_name',
    'website',
    'sector',
    'region_bucket',
    'tier',
    'signal_or_why',
    'angle',
    'custom_context',
    'prior_history',
    'contact_name',
    'role_title',
    'persona_guidance',
  ]),
  daily_send_cap: '30',
  min_delay_sec: '60',
  max_delay_sec: '120',
  smtp_host: 'smtp.example.com',
  smtp_port: '587',
  smtp_secure: 'false',
  smtp_user: '',
  smtp_pass: '',
  smtp_from_name: 'Co-Ventech Outreach',
  smtp_from_email: 'outreach@coventech.example',
  imap_host: 'imap.example.com',
  imap_port: '993',
  imap_secure: 'true',
  imap_user: '',
  imap_pass: '',
  dry_run: 'true',
  lsa_live_batch_approved: 'false',
  lsa_paused: 'false',
  lsa_start_date: '2026-12-14',
  lsa_campaign_completed_at: '',
  lsa_batch_size: '30',
  slack_enabled: 'false',
  slack_channel_id: '',
  slack_channel_name: '',
  slack_bot_token: '',
  slack_connected_at: '',
};

/**
 * Create a Cloudflare D1-compatible wrapper around a local better-sqlite3 database
 * for local Node execution and Vitest integration testing.
 */
export function createLocalD1(DatabaseCtor, dbPath = ':memory:') {
  const sqlite = new DatabaseCtor(dbPath);
  sqlite.pragma('foreign_keys = ON');

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const migrationPath = path.resolve(__dirname, '../../migrations/0001_init.sql');
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');
  sqlite.exec(migrationSql);

  // Additive migration 0002: ensure messages.read_at exists on existing local.db files
  const messageCols = sqlite.prepare("PRAGMA table_info('messages')").all();
  if (!messageCols.some((col) => col.name === 'read_at')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN read_at TEXT;');
  }
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_messages_inbound_unread ON messages(direction, read_at, replied_at);'
  );

  // Lightweight forward-compatible local migration for databases created before
  // outbound claim locking was introduced. D1 deployments use 0002_message_claim.sql.
  const messageColumns = sqlite.prepare('PRAGMA table_info(messages)').all();
  if (!messageColumns.some((column) => column.name === 'claimed_at')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN claimed_at TEXT;');
  }
  if (!messageColumns.some((column) => column.name === 'cancelled_at')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN cancelled_at TEXT;');
    sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_messages_pending_thread ON messages(contact_id, channel, direction, status, cancelled_at);'
    );
  }

  const companyColumns = sqlite.prepare('PRAGMA table_info(companies)').all();
  if (!companyColumns.some((column) => column.name === 'missing_fields_log')) {
    sqlite.exec("ALTER TABLE companies ADD COLUMN missing_fields_log TEXT NOT NULL DEFAULT '[]';");
  }
  if (!companyColumns.some((column) => column.name === 'import_status')) {
    sqlite.exec("ALTER TABLE companies ADD COLUMN import_status TEXT NOT NULL DEFAULT 'COMPLETE';");
  }

  // LSA flat leads, per-lead timezone/time overrides, and qualification.
  const flatColumns = {
    city: 'TEXT',
    state: 'TEXT',
    country: 'TEXT',
    timezone: 'TEXT',
    send_hour_local: 'INTEGER',
    send_minute_local: 'INTEGER',
    lead_source: "TEXT NOT NULL DEFAULT 'GENERIC'",
    is_flat_lead: 'INTEGER NOT NULL DEFAULT 0',
    import_order: 'INTEGER',
    last_prepared_on: 'TEXT',
  };
  for (const [name, type] of Object.entries(flatColumns)) {
    if (!companyColumns.some((column) => column.name === name)) {
      sqlite.exec(`ALTER TABLE companies ADD COLUMN ${name} ${type};`);
    }
  }
  const contactColumns = sqlite.prepare("PRAGMA table_info('contacts')").all();
  if (!contactColumns.some((column) => column.name === 'qualification_status')) {
    sqlite.exec("ALTER TABLE contacts ADD COLUMN qualification_status TEXT NOT NULL DEFAULT 'Pending';");
    sqlite.exec('ALTER TABLE contacts ADD COLUMN qualification_updated_at TEXT;');
  }
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_companies_flat_order ON companies(is_flat_lead, import_order);'
  );

  // Additive migration for databases created before the 3-day follow-up step.
  const messagesTable = sqlite    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'")
    .get();
  if (messagesTable && !String(messagesTable.sql || '').includes('FU_3D')) {
    sqlite.exec('PRAGMA foreign_keys = OFF;');
    sqlite.exec('PRAGMA legacy_alter_table = ON;');
    sqlite.exec('BEGIN;');
    sqlite.exec('ALTER TABLE messages RENAME TO messages_old;');
    sqlite.exec(`CREATE TABLE messages (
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
      claimed_at TEXT,
      open_count INTEGER NOT NULL DEFAULT 0,
      last_opened_at TEXT,
      sent_at TEXT,
      replied_at TEXT,
      read_at TEXT,
      cancelled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`);
    sqlite.exec(`INSERT INTO messages (
      id, company_id, contact_id, cycle_number, channel, direction, step, status,
      subject, body, secondary_body, custom_prompt_used, smtp_message_id,
      scheduled_send_at, claimed_at, open_count, last_opened_at, sent_at,
      replied_at, read_at, cancelled_at, created_at
    )
    SELECT
      id, company_id, contact_id, cycle_number, channel, direction, step, status,
      subject, body, secondary_body, custom_prompt_used, smtp_message_id,
      scheduled_send_at, claimed_at, open_count, last_opened_at, sent_at,
      replied_at, read_at, cancelled_at, created_at
    FROM messages_old;`);
    sqlite.exec('DROP TABLE messages_old;');
    sqlite.exec('COMMIT;');
    sqlite.exec('PRAGMA legacy_alter_table = OFF;');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(company_id, contact_id, cycle_number);'
    );
    sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_messages_queue ON messages(status, scheduled_send_at);'
    );
    sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_messages_inbound_unread ON messages(direction, read_at, replied_at);'
    );
    sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_messages_pending_thread ON messages(contact_id, channel, direction, status, cancelled_at);'
    );
  }

  // Multi-sender accounts. Credentials live in env/secrets; this table holds
  // only metadata and runtime status.
  sqlite.exec(`CREATE TABLE IF NOT EXISTS sender_accounts (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('SMTP','HOSTINGER_API','GMAIL_API')),
    from_email TEXT NOT NULL,
    from_name TEXT,
    daily_cap INTEGER NOT NULL DEFAULT 15,
    active INTEGER NOT NULL DEFAULT 1,
    last_verified_at TEXT,
    last_error TEXT,
    verify_requested INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );`);
  const finalMessageCols = sqlite.prepare("PRAGMA table_info('messages')").all();
  if (!finalMessageCols.some((column) => column.name === 'sender_account_id')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN sender_account_id TEXT;');
  }

  // Query indexes for the always-on daemon and reply notifications.
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_messages_outbound_sent ON messages(direction, channel, sent_at);
    CREATE INDEX IF NOT EXISTS idx_messages_outbound_queue ON messages(direction, channel, status, scheduled_send_at);
    CREATE INDEX IF NOT EXISTS idx_messages_status_claimed ON messages(status, claimed_at);
    CREATE INDEX IF NOT EXISTS idx_messages_sender_status ON messages(sender_account_id, status);
    CREATE INDEX IF NOT EXISTS idx_messages_inbound_read ON messages(direction, read_at);
  `);
  sqlite.exec(`INSERT OR IGNORE INTO sender_accounts
    (id, label, provider, from_email, from_name, daily_cap, active)
    VALUES
    ('gmail', 'Zubair — Gmail', 'SMTP', 'zubair@co-ventech.com', 'Zubair', 15, 1),
    ('hostinger', 'Brendon — Hostinger', 'HOSTINGER_API', 'brendon.cadell@co-ventech.us', 'Brendon Cadell', 15, 1);`);
  sqlite.exec(`CREATE TABLE IF NOT EXISTS slack_notifications (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL UNIQUE,
    channel_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    slack_ts TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    sent_at TEXT
  );`);

  const companyCols2 = sqlite.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
  if (!companyCols2.includes('lead_type')) {
    sqlite.exec("ALTER TABLE companies ADD COLUMN lead_type TEXT NOT NULL DEFAULT 'GENERAL';");
    sqlite.exec(`UPDATE companies SET lead_type = 'LSA'
      WHERE lead_source = 'LSA' OR COALESCE(is_flat_lead, 0) = 1;`);
  }
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_companies_lead_type ON companies(lead_type);');

  sqlite.exec(`CREATE TABLE IF NOT EXISTS experiments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    lead_type TEXT NOT NULL DEFAULT 'LSA',
    scope TEXT NOT NULL DEFAULT 'initial',
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    started_at TEXT,
    paused_at TEXT,
    completed_at TEXT
  );`);

  sqlite.exec(`CREATE TABLE IF NOT EXISTS experiment_variants (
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
  );`);

  sqlite.exec(`CREATE TABLE IF NOT EXISTS experiment_assignments (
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
  );`);
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_exp_assignments_exp_var ON experiment_assignments(experiment_id, variant_id);');
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_exp_assignments_lead ON experiment_assignments(lead_id);');

  const msgCols2 = sqlite.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  if (!msgCols2.includes('experiment_id')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN experiment_id TEXT;');
  }
  if (!msgCols2.includes('variant_id')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN variant_id TEXT;');
  }
  if (!msgCols2.includes('template_version')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN template_version TEXT;');
  }
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_messages_experiment ON messages(experiment_id, variant_id);');

  // Migration 0013: bounce detection and lead parking.
  const companyCols3 = sqlite.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
  if (!companyCols3.includes('parked_at')) {
    sqlite.exec('ALTER TABLE companies ADD COLUMN parked_at TEXT;');
  }
  if (!companyCols3.includes('park_reason')) {
    sqlite.exec('ALTER TABLE companies ADD COLUMN park_reason TEXT;');
  }
  const msgCols3 = sqlite.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  if (!msgCols3.includes('is_bounce')) {
    sqlite.exec('ALTER TABLE messages ADD COLUMN is_bounce INTEGER NOT NULL DEFAULT 0;');
  }
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_messages_inbound_bounce ON messages(company_id, direction, is_bounce, created_at);');

  return {
    _sqlite: sqlite,
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let boundParams = [];
      return {
        bind(...params) {
          boundParams = params.map((p) => (p === undefined ? null : p));
          return this;
        },
        async all() {
          const results = stmt.all(...boundParams);
          return { success: true, results };
        },
        async first(colName) {
          const row = stmt.get(...boundParams);
          if (!row) return null;
          return colName ? row[colName] : row;
        },
        async run() {
          const info = stmt.run(...boundParams);
          return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
        },
      };
    },
    async batch(statements) {
      const tx = sqlite.transaction(() => {
        const out = [];
        for (const s of statements) {
          out.push(s);
        }
        return out;
      });
      tx();
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
  };
}

export function parseJsonSafe(str, fallback = {}) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function hydrateCompany(row) {
  if (!row) return null;
  const missingFields = parseJsonSafe(row.missing_fields_log, []);
  return {
    ...row,
    custom_context: parseJsonSafe(row.custom_context, {}),
    missing_fields_log: Array.isArray(missingFields) ? missingFields : [],
    import_status: row.import_status || 'COMPLETE',
    current_cycle: Number(row.current_cycle || 1),
    is_flat_lead: Boolean(row.is_flat_lead),
    import_order: row.import_order === null || row.import_order === undefined ? null : Number(row.import_order),
    send_hour_local: row.send_hour_local === null || row.send_hour_local === undefined ? null : Number(row.send_hour_local),
    send_minute_local: row.send_minute_local === null || row.send_minute_local === undefined ? null : Number(row.send_minute_local),
  };
}

export function hydrateContact(row) {
  if (!row) return null;
  return {
    ...row,
    persona_slot: Number(row.persona_slot),
    has_email: Boolean(row.has_email),
    has_linkedin: Boolean(row.has_linkedin),
    has_personal_phone: Boolean(row.has_personal_phone),
    qualification_status: row.qualification_status || 'Pending',
  };
}

export function hydrateMessage(row) {
  if (!row) return null;
  return {
    ...row,
    cycle_number: Number(row.cycle_number || 1),
    open_count: Number(row.open_count || 0),
  };
}

// Env fallbacks for settings that can also live in .env. A non-empty D1 value
// wins; empty D1 values fall through so the env value is reported truthfully.
const SETTINGS_ENV_FALLBACKS = {
  smtp_host: 'SMTP_HOST',
  smtp_port: 'SMTP_PORT',
  smtp_secure: 'SMTP_SECURE',
  smtp_user: 'SMTP_USER',
  smtp_pass: 'SMTP_PASS',
  smtp_from_name: 'SMTP_FROM_NAME',
  smtp_from_email: 'SMTP_FROM_EMAIL',
  imap_host: 'IMAP_HOST',
  imap_port: 'IMAP_PORT',
  imap_secure: 'IMAP_SECURE',
  imap_user: 'IMAP_USER',
  imap_pass: 'IMAP_PASS',
  daily_send_cap: 'DAILY_SEND_CAP',
  min_delay_sec: 'MIN_DELAY_SEC',
  max_delay_sec: 'MAX_DELAY_SEC',
  slack_bot_token: 'SLACK_BOT_TOKEN',
};

export async function getAppSettings(db, env = {}) {
  const { results } = await db.prepare('SELECT key, value FROM app_settings').all();
  const merged = {
    ...DEFAULT_SETTINGS,
    ai_gemini_model: env.DEFAULT_GEMINI_MODEL || DEFAULT_SETTINGS.ai_gemini_model,
    ai_deepseek_model: env.DEFAULT_DEEPSEEK_MODEL || DEFAULT_SETTINGS.ai_deepseek_model,
  };
  for (const row of results || []) {
    merged[row.key] = row.value;
  }
  // One-time read fallback for settings stored under the old Gemini-only keys.
  const legacyMap = {
    gemini_model: 'ai_gemini_model',
    gemini_system_instructions: 'ai_system_instructions',
    gemini_email_template: 'ai_email_template',
    gemini_persona_slot1: 'ai_persona_slot1',
    gemini_persona_slot2: 'ai_persona_slot2',
    gemini_persona_slot_other: 'ai_persona_slot_other',
    gemini_email_constraints: 'ai_email_constraints',
    gemini_linkedin_constraints: 'ai_linkedin_constraints',
    gemini_sms_constraints: 'ai_sms_constraints',
    gemini_injected_context_fields: 'ai_injected_context_fields',
  };
  const stored = new Map((results || []).map((row) => [row.key, row.value]));
  for (const [legacyKey, nextKey] of Object.entries(legacyMap)) {
    if (stored.has(nextKey)) continue;
    if (!stored.has(legacyKey)) continue;
    // The old engineering template is not a user customization; replace it.
    if (
      (legacyKey === 'gemini_email_template' &&
        /Noticed \{\{Company\}\} is hiring for/i.test(String(stored.get(legacyKey)))) ||
      (legacyKey === 'gemini_system_instructions' &&
        /senior B2B enterprise outbound strategist/i.test(String(stored.get(legacyKey))))
    ) {
      continue;
    }
    merged[nextKey] = stored.get(legacyKey);
  }
  for (const [key, envKey] of Object.entries(SETTINGS_ENV_FALLBACKS)) {
    const storedValue = stored.has(key) ? String(stored.get(key) ?? '') : '';
    if (storedValue.trim() !== '') continue;
    const envValue = env[envKey];
    if (envValue !== undefined && envValue !== null && String(envValue).trim() !== '') {
      merged[key] = String(envValue);
    }
  }
  // API keys are backend-only and must never come from D1.
  merged.deepseek_api_key = env.DEEPSEEK_API_KEY || '';
  merged.gemini_api_key = env.GEMINI_API_KEY || '';
  return merged;
}

export async function setAppSettings(db, updates = {}) {
  const now = new Date().toISOString();
  for (const [key, val] of Object.entries(updates)) {
    if (val === undefined) continue;
    await db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(key, String(val), now)
      .run();
  }
}

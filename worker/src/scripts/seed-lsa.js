import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createLocalD1 } from '../db/client.js';
import { normalizeFlatLeadRows } from '../utils/normalizer.js';

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((value) => String(value).trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    if (row.some((value) => String(value).trim() !== '')) rows.push(row);
  }
  return rows;
}

const csvPath = process.argv[2] || path.resolve(process.cwd(), '../LSA_Merged_Contacts.csv');
const dbPath = process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'local.db');
if (!fs.existsSync(csvPath)) {
  console.error(`[seed-lsa] CSV not found: ${csvPath}`);
  process.exit(1);
}

const table = parseCsv(fs.readFileSync(csvPath, 'utf8'));
const headers = table.shift().map((h) => h.trim());
const rawRows = table.map((values) => Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ''])));

const db = createLocalD1(Database, dbPath);
const sqlite = db._sqlite;

const existing = new Set(
  sqlite.prepare('SELECT email FROM contacts WHERE email IS NOT NULL').all().map((r) => String(r.email).toLowerCase())
);
const maxRow = sqlite.prepare('SELECT MAX(import_order) AS max_order FROM companies WHERE is_flat_lead = 1').get();
const leads = normalizeFlatLeadRows(rawRows, { importOrderStart: Number(maxRow?.max_order || 0) + 1 });

const insertCompany = sqlite.prepare(
  `INSERT INTO companies (
    id, company_name, website, sector, sub_sector, location_raw, region_bucket,
    company_phone, tier, signal_or_why, angle, arabic_name, custom_context,
    pipeline_stage, current_cycle, pip_note, missing_fields_log, import_status,
    created_at, updated_at, city, state, country, timezone, lead_source,
    is_flat_lead, import_order
  ) VALUES (?, ?, NULL, ?, NULL, ?, ?, ?, NULL, NULL, NULL, NULL, ?, 'NEW_LEADS', 1, NULL, '[]', 'COMPLETE', ?, ?, ?, ?, ?, ?, 'LSA', 1, ?)`
);
const insertContact = sqlite.prepare(
  `INSERT INTO contacts (
    id, company_id, persona_slot, persona_label, full_name, role_title,
    email, linkedin_url, personal_phone, has_email, has_linkedin, has_personal_phone,
    qualification_status
  ) VALUES (?, ?, 1, ?, ?, ?, ?, NULL, NULL, 1, 0, 0, 'Pending')`
);

let inserted = 0;
const tx = sqlite.transaction(() => {
  const now = new Date().toISOString();
  for (const lead of leads) {
    const contact = lead.contacts[0];
    const email = String(contact.email || '').toLowerCase();
    if (!email || existing.has(email)) continue;
    existing.add(email);
    insertCompany.run(
      lead.id,
      lead.company_name,
      lead.sector,
      lead.location_raw,
      lead.region_bucket,
      lead.company_phone,
      JSON.stringify(lead.custom_context || {}),
      now,
      now,
      lead.city,
      lead.state,
      lead.country,
      lead.timezone,
      lead.import_order
    );
    insertContact.run(
      contact.id,
      lead.id,
      contact.persona_label,
      contact.full_name,
      contact.role_title,
      contact.email
    );
    inserted++;
  }
});
tx();

console.log(`[seed-lsa] Parsed ${rawRows.length} rows, inserted ${inserted} new leads, skipped ${rawRows.length - inserted}.`);
db._sqlite.close();

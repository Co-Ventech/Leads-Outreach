import fs from 'node:fs';
import path from 'node:path';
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

function q(value) {
  if (value === null || value === undefined || value === '') return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

const csvPath = process.argv[2] || path.resolve(process.cwd(), '../LSA_Merged_Contacts.csv');
const outPath = process.argv[3] || path.resolve(process.cwd(), 'lsa-production-seed.sql');
const table = parseCsv(fs.readFileSync(csvPath, 'utf8'));
const headers = table.shift().map((h) => h.trim());
const rawRows = table.map((values) => Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ''])));
const leads = normalizeFlatLeadRows(rawRows, { importOrderStart: 1 });

const lines = [];
lines.push('DROP TABLE IF EXISTS _lsa_seed;');
lines.push(`CREATE TABLE _lsa_seed (
  company_id TEXT, company_name TEXT, sector TEXT, location_raw TEXT, region_bucket TEXT,
  company_phone TEXT, city TEXT, state TEXT, country TEXT, timezone TEXT,
  import_order INTEGER, contact_id TEXT, persona_label TEXT, full_name TEXT,
  role_title TEXT, email TEXT
);`);

const chunkSize = 150;
for (let i = 0; i < leads.length; i += chunkSize) {
  const chunk = leads.slice(i, i + chunkSize);
  const values = chunk.map((lead) => {
    const contact = lead.contacts[0];
    return `(${[
      q(lead.id),
      q(lead.company_name),
      q(lead.sector),
      q(lead.location_raw),
      q(lead.region_bucket),
      q(lead.company_phone),
      q(lead.city),
      q(lead.state),
      q(lead.country),
      q(lead.timezone),
      lead.import_order,
      q(contact.id),
      q(contact.persona_label),
      q(contact.full_name),
      q(contact.role_title),
      q(contact.email),
    ].join(', ')})`;
  });
  lines.push(
    `INSERT INTO _lsa_seed VALUES ${values.join(',\n')};`
  );
}

lines.push(`INSERT INTO companies (
  id, company_name, website, sector, sub_sector, location_raw, region_bucket,
  company_phone, tier, signal_or_why, angle, arabic_name, custom_context,
  pipeline_stage, current_cycle, pip_note, missing_fields_log, import_status,
  created_at, updated_at, city, state, country, timezone, lead_source,
  is_flat_lead, import_order
)
SELECT s.company_id, s.company_name, NULL, s.sector, NULL, s.location_raw, s.region_bucket,
  s.company_phone, NULL, NULL, NULL, NULL, '{"source":"LSA"}',
  'NEW_LEADS', 1, NULL, '[]', 'COMPLETE',
  datetime('now'), datetime('now'), s.city, s.state, s.country, s.timezone, 'LSA', 1, s.import_order
FROM _lsa_seed s
WHERE NOT EXISTS (SELECT 1 FROM contacts c WHERE lower(c.email) = lower(s.email))
  AND NOT EXISTS (SELECT 1 FROM companies co WHERE co.id = s.company_id);`);

lines.push(`INSERT INTO contacts (
  id, company_id, persona_slot, persona_label, full_name, role_title,
  email, linkedin_url, personal_phone, has_email, has_linkedin, has_personal_phone,
  qualification_status
)
SELECT s.contact_id, s.company_id, 1, s.persona_label, s.full_name, s.role_title,
  s.email, NULL, NULL, 1, 0, 0, 'Pending'
FROM _lsa_seed s
WHERE EXISTS (SELECT 1 FROM companies co WHERE co.id = s.company_id)
  AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id = s.contact_id);`);

lines.push('DROP TABLE _lsa_seed;');
lines.push("SELECT (SELECT COUNT(*) FROM companies WHERE is_flat_lead=1) AS flat_leads, (SELECT COUNT(*) FROM contacts) AS contacts, (SELECT COUNT(*) FROM messages) AS messages;");

fs.writeFileSync(outPath, lines.join('\n'));
console.log(`[gen-seed] ${leads.length} leads -> ${outPath}`);

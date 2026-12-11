import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createLocalD1 } from '../db/client.js';

const dbPath = process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'local.db');
const db = createLocalD1(Database, dbPath);
const sqlite = db._sqlite;

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = path.resolve(process.cwd(), `leads-backup-${stamp}.json`);

const dump = {
  companies: sqlite.prepare('SELECT * FROM companies').all(),
  contacts: sqlite.prepare('SELECT * FROM contacts').all(),
  messages: sqlite.prepare('SELECT * FROM messages').all(),
  message_events: sqlite.prepare('SELECT * FROM message_events').all(),
};
fs.writeFileSync(backupPath, JSON.stringify(dump, null, 2));

const wipe = sqlite.transaction(() => {
  sqlite.exec('DELETE FROM message_events; DELETE FROM messages; DELETE FROM contacts; DELETE FROM companies;');
});
wipe();

console.log(`[reset-leads] Backed up ${backupPath}`);
console.log(
  `[reset-leads] Removed ${dump.companies.length} companies, ${dump.contacts.length} contacts, ${dump.messages.length} messages. app_settings kept.`
);
db._sqlite.close();

import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const workerDir = resolve(__dirname, '..', 'worker');

const args = process.argv.slice(2);
const isRemote = args.includes('--remote');
const targetFlag = isRemote ? '--remote' : '--local';

const sql = [
  'DELETE FROM message_events;',
  'DELETE FROM messages;',
  'DELETE FROM contacts;',
  'DELETE FROM companies;',
].join(' ');

console.log(`Cleaning up lead data (${isRemote ? 'REMOTE D1' : 'LOCAL D1'})...`);

execSync(`npx wrangler d1 execute coventech-leads-db ${targetFlag} --command "${sql}"`, {
  cwd: workerDir,
  stdio: 'inherit',
});

console.log('Done! All lead, contact, message, event, and notification records have been removed.');

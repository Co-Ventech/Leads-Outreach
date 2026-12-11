import 'node:process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import Database from 'better-sqlite3';
import { createApp } from './index.js';
import { createLocalD1 } from './db/client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.SQLITE_DB_PATH || path.resolve(__dirname, '../local.db');
const db = createLocalD1(Database, dbPath);

const app = createApp();
const port = Number(process.env.PORT || 8787);

const env = {
  DB: db,
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'coventech-admin',
  ADMIN_TOKEN: process.env.ADMIN_TOKEN || 'coventech-local-session-token',
  ADMIN_AUTH_REQUIRED: process.env.ADMIN_AUTH_REQUIRED || 'false',
  INTERNAL_WORKER_KEY: process.env.INTERNAL_WORKER_KEY || 'coventech-internal-daemon-key',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  DEFAULT_GEMINI_MODEL: process.env.DEFAULT_GEMINI_MODEL || 'gemini-flash-lite-latest',
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY || '',
  DEFAULT_DEEPSEEK_MODEL: process.env.DEFAULT_DEEPSEEK_MODEL || 'deepseek-flash',
  PUBLIC_WORKER_URL: process.env.PUBLIC_WORKER_URL || `http://localhost:${port}`,
  CORS_ORIGINS: process.env.CORS_ORIGINS || '',
  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: process.env.SMTP_PORT || '',
  SMTP_SECURE: process.env.SMTP_SECURE || '',
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  SMTP_FROM_NAME: process.env.SMTP_FROM_NAME || '',
  SMTP_FROM_EMAIL: process.env.SMTP_FROM_EMAIL || '',
  IMAP_HOST: process.env.IMAP_HOST || '',
  IMAP_PORT: process.env.IMAP_PORT || '',
  IMAP_SECURE: process.env.IMAP_SECURE || '',
  IMAP_USER: process.env.IMAP_USER || '',
  IMAP_PASS: process.env.IMAP_PASS || '',
};

console.log(`[Co-Ventech Worker] Local SQLite DB: ${dbPath}`);
console.log(`[Co-Ventech Worker] Listening on http://localhost:${port}`);

serve({
  fetch: (req) => app.fetch(req, env),
  port,
});

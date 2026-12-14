import { getAppSettings } from '../db/client.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function activeAccountIds(accounts = []) {
  return accounts.filter((account) => Number(account.active) === 1).map((account) => account.id);
}

export async function listSenderAccounts(db) {
  const { results } = await db
    .prepare('SELECT * FROM sender_accounts ORDER BY created_at ASC, id ASC')
    .all();
  return results || [];
}

export function utcDayBounds(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start.getTime() + DAY_MS);
  return { start: start.toISOString(), end: end.toISOString() };
}

export async function accountSentCounts(db, now = new Date()) {
  const { start, end } = utcDayBounds(now);
  const { results } = await db
    .prepare(
      `SELECT COALESCE(sender_account_id, 'gmail') AS account_id, COUNT(*) AS cnt
       FROM messages
       WHERE channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND (
           (status IN ('SENT', 'OPENED', 'REPLIED') AND sent_at >= ? AND sent_at < ?) OR
           (status = 'SENDING' AND claimed_at >= ? AND claimed_at < ?)
         )
       GROUP BY COALESCE(sender_account_id, 'gmail')`
    )
    .bind(start, end, start, end)
    .all();
  return new Map((results || []).map((row) => [row.account_id, Number(row.cnt || 0)]));
}

export async function accountSendCounts(db, now = new Date()) {
  const { start, end } = utcDayBounds(now);
  const { results } = await db
    .prepare(
      `SELECT COALESCE(sender_account_id, 'gmail') AS account_id, COUNT(*) AS cnt
       FROM messages
       WHERE channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND status IN ('QUEUED', 'SENDING', 'SENT', 'OPENED', 'REPLIED')
         AND (
           (sent_at >= ? AND sent_at < ?) OR
           (scheduled_send_at >= ? AND scheduled_send_at < ?)
         )
       GROUP BY COALESCE(sender_account_id, 'gmail')`
    )
    .bind(start, end, start, end)
    .all();
  return new Map((results || []).map((row) => [row.account_id, Number(row.cnt || 0)]));
}

/**
 * Exact sends for the day: only messages the provider confirmed (SENT and the
 * statuses it later becomes). Queued and in-flight messages are not counted.
 */
export async function accountDeliveredCounts(db, now = new Date()) {
  const { start, end } = utcDayBounds(now);
  const { results } = await db
    .prepare(
      `SELECT COALESCE(sender_account_id, 'gmail') AS account_id, COUNT(*) AS cnt
       FROM messages
       WHERE channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND status IN ('SENT', 'OPENED', 'REPLIED')
         AND sent_at >= ? AND sent_at < ?
       GROUP BY COALESCE(sender_account_id, 'gmail')`
    )
    .bind(start, end)
    .all();
  return new Map((results || []).map((row) => [row.account_id, Number(row.cnt || 0)]));
}

/**
 * All-time confirmed sends per account, so the UI can show the same cumulative
 * number the provider's Sent folder shows.
 */
export async function accountDeliveredTotalCounts(db) {
  const { results } = await db
    .prepare(
      `SELECT COALESCE(sender_account_id, 'gmail') AS account_id, COUNT(*) AS cnt
       FROM messages
       WHERE channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND status IN ('SENT', 'OPENED', 'REPLIED')
       GROUP BY COALESCE(sender_account_id, 'gmail')`
    )
    .all();
  return new Map((results || []).map((row) => [row.account_id, Number(row.cnt || 0)]));
}

export async function listSenderAccountsWithCounts(db, now = new Date()) {
  const [accounts, counts, deliveredCounts, totalCounts] = await Promise.all([
    listSenderAccounts(db),
    accountSendCounts(db, now),
    accountDeliveredCounts(db, now),
    accountDeliveredTotalCounts(db),
  ]);
  return accounts.map((account) => ({
    ...account,
    active: Number(account.active) === 1,
    daily_cap: Number(account.daily_cap || 15),
    // Allocated today: queued + sending + already sent. Used for assignment so
    // the CRM never queues more than the account can send.
    sent_24h: counts.get(account.id) || 0,
    // Exact confirmed sends today and all-time. These are the numbers shown.
    sent_today: deliveredCounts.get(account.id) || 0,
    sent_total: totalCounts.get(account.id) || 0,
    configured:
      account.provider === 'HOSTINGER_API'
        ? Boolean(process.env.HOSTINGER_MAIL_API_TOKEN || globalThis.__envHostingerToken)
        : true,
  }));
}

export async function pickSenderAccount(db, { now = new Date(), exclude = new Set() } = {}) {
  const accounts = await listSenderAccountsWithCounts(db, now);
  const eligible = accounts
    .filter((account) => account.active && !exclude.has(account.id))
    .filter((account) => account.sent_24h < account.daily_cap)
    .sort((a, b) => a.sent_24h - b.sent_24h || a.id.localeCompare(b.id));
  return eligible[0] || null;
}

export async function totalActiveCap(db) {
  const accounts = await listSenderAccounts(db);
  return accounts
    .filter((account) => Number(account.active) === 1)
    .reduce((sum, account) => sum + Number(account.daily_cap || 15), 0);
}

/**
 * Daemon-facing config. Credentials come from Cloudflare secrets / env only;
 * D1 holds no passwords or tokens.
 */
export async function daemonAccounts(db, env) {
  const settings = await getAppSettings(db, env);
  const accounts = await listSenderAccounts(db);
  return accounts
    .filter((account) => Number(account.active) === 1)
    .map((account) => {
      if (account.provider === 'HOSTINGER_API') {
        return {
          id: account.id,
          provider: 'HOSTINGER_API',
          from_email: env.HOSTINGER_FROM_EMAIL || account.from_email,
          from_name: env.HOSTINGER_FROM_NAME || account.from_name,
          api_token: env.HOSTINGER_MAIL_API_TOKEN || '',
          mailbox_resource_id: env.HOSTINGER_MAILBOX_RESOURCE_ID || '',
          daily_cap: Number(account.daily_cap || 15),
          verify_requested: Number(account.verify_requested) === 1,
        };
      }
      return {
        id: account.id,
        provider: 'SMTP',
        from_email: settings.smtp_from_email || settings.smtp_user || account.from_email,
        from_name: settings.smtp_from_name || account.from_name,
        smtp_host: settings.smtp_host,
        smtp_port: settings.smtp_port,
        smtp_secure: settings.smtp_secure,
        smtp_user: settings.smtp_user,
        smtp_pass: settings.smtp_pass,
        imap_host: settings.imap_host,
        imap_port: settings.imap_port,
        imap_secure: settings.imap_secure,
        imap_user: settings.imap_user,
        imap_pass: settings.imap_pass,
        daily_cap: Number(account.daily_cap || 15),
        verify_requested: Number(account.verify_requested) === 1,
      };
    });
}

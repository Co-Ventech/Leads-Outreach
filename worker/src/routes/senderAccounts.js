import { Hono } from 'hono';
import { listSenderAccountsWithCounts } from '../services/senderAccounts.js';

function safeAccount(account, env) {
  return {
    id: account.id,
    label: account.label,
    provider: account.provider,
    from_email: account.from_email,
    from_name: account.from_name,
    daily_cap: account.daily_cap,
    active: account.active,
    sent_24h: account.sent_24h,
    last_verified_at: account.last_verified_at || null,
    last_error: account.last_error || null,
    verify_requested: Boolean(account.verify_requested),
    configured:
      account.provider === 'HOSTINGER_API'
        ? Boolean(env.HOSTINGER_MAIL_API_TOKEN)
        : account.provider === 'GMAIL_API'
          ? Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN)
          : true,
  };
}

export function createSenderAccountsRouter() {
  const app = new Hono();

  app.get('/', async (c) => {
    const accounts = await listSenderAccountsWithCounts(c.env.DB);
    return c.json({ accounts: accounts.map((account) => safeAccount(account, c.env)) });
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT * FROM sender_accounts WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ error: 'Sender account not found' }, 404);
    const body = await c.req.json().catch(() => ({}));
    const cap =
      body.daily_cap === undefined
        ? Number(existing.daily_cap || 15)
        : Math.max(1, Math.min(100, Number(body.daily_cap) || 15));
    await c.env.DB.prepare(
      `UPDATE sender_accounts
       SET label = ?, from_name = ?, daily_cap = ?, active = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        body.label !== undefined ? String(body.label) : existing.label,
        body.from_name !== undefined ? String(body.from_name) : existing.from_name,
        cap,
        body.active !== undefined ? (body.active ? 1 : 0) : existing.active,
        new Date().toISOString(),
        id
      )
      .run();
    const accounts = await listSenderAccountsWithCounts(c.env.DB);
    return c.json({ accounts: accounts.map((account) => safeAccount(account, c.env)) });
  });

  app.post('/:id/test', async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT id FROM sender_accounts WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ error: 'Sender account not found' }, 404);
    await c.env.DB.prepare(
      'UPDATE sender_accounts SET verify_requested = 1, last_error = NULL, updated_at = ? WHERE id = ?'
    )
      .bind(new Date().toISOString(), id)
      .run();
    return c.json({ ok: true, queued: true });
  });

  return app;
}

import { Hono } from 'hono';
import { setAppSettings } from '../db/client.js';
import {
  getSlackConfig,
  listSlackChannels,
  sendSlackTest,
} from '../services/slack.js';

export function createSlackRouter() {
  const app = new Hono();

  app.get('/status', async (c) => {
    const config = await getSlackConfig(c.env.DB, c.env);
    const last = await c.env.DB.prepare(
      `SELECT status, sent_at, last_error, attempts, created_at
         FROM slack_notifications
        ORDER BY created_at DESC
        LIMIT 1`
    ).first();
    const { results } = await c.env.DB.prepare(
      `SELECT status, COUNT(*) AS cnt FROM slack_notifications GROUP BY status`
    ).all();
    const counts = Object.fromEntries((results || []).map((row) => [row.status, Number(row.cnt || 0)]));
    return c.json({
      enabled: config.enabled,
      channel_id: config.channelId,
      channel_name: config.channelName,
      token_configured: Boolean(config.token),
      connected: config.connected,
      last_notification: last || null,
      counts,
    });
  });

  app.get('/channels', async (c) => {
    const config = await getSlackConfig(c.env.DB, c.env);
    if (!config.token) {
      return c.json({ error: 'Slack bot token is not configured' }, 400);
    }
    try {
      const channels = await listSlackChannels({ token: config.token });
      return c.json({ channels });
    } catch (err) {
      return c.json({ error: err.message }, 400);
    }
  });

  app.put('/settings', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const updates = {};
    if (body.bot_token !== undefined) {
      const token = String(body.bot_token).trim();
      if (!token.startsWith('••••')) updates.slack_bot_token = token;
    }
    if (body.channel_id !== undefined) updates.slack_channel_id = String(body.channel_id).trim();
    if (body.channel_name !== undefined) updates.slack_channel_name = String(body.channel_name).trim();
    if (body.enabled !== undefined) updates.slack_enabled = body.enabled ? 'true' : 'false';

    const current = await getSlackConfig(c.env.DB, c.env);
    const nextToken = updates.slack_bot_token !== undefined ? updates.slack_bot_token : current.token;
    const nextChannel =
      updates.slack_channel_id !== undefined ? updates.slack_channel_id : current.channelId;
    const nextEnabled =
      updates.slack_enabled !== undefined ? updates.slack_enabled === 'true' : current.enabled;

    if (nextEnabled && !nextToken) {
      return c.json({ error: 'A Slack bot token is required before enabling notifications' }, 400);
    }
    if (nextEnabled && !nextChannel) {
      return c.json({ error: 'Select a channel before enabling Slack notifications' }, 400);
    }

    if (updates.slack_bot_token) updates.slack_connected_at = new Date().toISOString();
    if (Object.keys(updates).length) await setAppSettings(c.env.DB, updates);

    const config = await getSlackConfig(c.env.DB, c.env);
    return c.json({
      ok: true,
      enabled: config.enabled,
      channel_id: config.channelId,
      channel_name: config.channelName,
      token_configured: Boolean(config.token),
      connected: config.connected,
    });
  });

  app.post('/test', async (c) => {
    const config = await getSlackConfig(c.env.DB, c.env);
    if (!config.token) {
      return c.json({ error: 'Slack bot token is not configured' }, 400);
    }
    if (!config.channelId) {
      return c.json({ error: 'Select a Slack channel first' }, 400);
    }
    try {
      const result = await sendSlackTest({
        token: config.token,
        channel: config.channelId,
        channelName: config.channelName,
      });
      return c.json({ ok: true, ts: result.ts });
    } catch (err) {
      return c.json({ error: err.message }, 400);
    }
  });

  return app;
}

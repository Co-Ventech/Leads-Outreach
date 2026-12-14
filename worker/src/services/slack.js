import { getAppSettings } from '../db/client.js';
import { stripQuotedReply } from '../utils/replyParser.js';

const SLACK_API = 'https://slack.com/api';
const MAX_REPLY_CHARS = 2500;
const MAX_ATTEMPTS = 5;

function escapeMrkdwn(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function truncate(value, max = MAX_REPLY_CHARS) {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function formatSlackTime(iso) {
  const date = new Date(iso || Date.now());
  if (Number.isNaN(date.getTime())) return String(iso || '');
  return `${date.toLocaleString('en-GB', {
    timeZone: 'UTC',
    dateStyle: 'medium',
    timeStyle: 'short',
  })} UTC`;
}

export async function getSlackConfig(db, env = {}) {
  const settings = await getAppSettings(db, env);
  const token = String(settings.slack_bot_token || env.SLACK_BOT_TOKEN || '').trim();
  const channelId = String(settings.slack_channel_id || '').trim();
  return {
    enabled: String(settings.slack_enabled).toLowerCase() === 'true',
    channelId,
    channelName: String(settings.slack_channel_name || '').trim(),
    token,
    connected: Boolean(token && channelId),
  };
}

async function slackCall({ token, method, body = {}, fetchImpl = fetch }) {
  if (!token) throw new Error('Slack bot token is not configured');
  const res = await fetchImpl(`${SLACK_API}/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(`Slack ${method} failed: ${data.error || `HTTP ${res.status}`}`);
  }
  return data;
}

export async function listSlackChannels({ token, fetchImpl = fetch }) {
  const data = await slackCall({
    token,
    method: 'conversations.list',
    body: { limit: 200, exclude_archived: true, types: 'public_channel' },
    fetchImpl,
  });
  return (data.channels || []).map((channel) => ({
    id: channel.id,
    name: channel.name,
    is_private: Boolean(channel.is_private),
  }));
}

export function buildSlackReplyPayload({ lead, reply, receivingEmail, profileUrl }) {
  const leadName = lead?.name || lead?.email || 'Unknown lead';
  const leadEmail = lead?.email || '';
  const subject = reply?.subject || '(no subject)';
  const body = truncate(stripQuotedReply(reply?.body || ''));
  const when = formatSlackTime(reply?.replied_at || reply?.created_at);

  return {
    text: `New reply from ${leadName} <${leadEmail}> — ${subject}`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: 'New lead reply', emoji: false },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Lead*\n${escapeMrkdwn(leadName)}` },
          { type: 'mrkdwn', text: `*Email*\n${escapeMrkdwn(leadEmail || '—')}` },
          { type: 'mrkdwn', text: `*Received at*\n${escapeMrkdwn(receivingEmail || '—')}` },
          { type: 'mrkdwn', text: `*When*\n${when}` },
        ],
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Subject*\n${escapeMrkdwn(subject)}\n\n${escapeMrkdwn(body || '(empty reply)')}`,
        },
      },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            style: 'primary',
            text: { type: 'plain_text', text: 'Open in CRM', emoji: false },
            url: profileUrl,
          },
        ],
      },
    ],
  };
}

export async function sendSlackMessage({ token, channel, text, blocks, fetchImpl = fetch }) {
  return slackCall({
    token,
    method: 'chat.postMessage',
    body: { channel, text, ...(blocks ? { blocks } : {}) },
    fetchImpl,
  });
}

export async function sendSlackTest({ token, channel, channelName, fetchImpl = fetch }) {
  return sendSlackMessage({
    token,
    channel,
    fetchImpl,
    text: 'Co-Ventech CRM test notification — Slack is connected.',
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: 'Slack connected', emoji: false } },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `This is a test notification from the Co-Ventech CRM.${
            channelName ? `\nChannel: *#${escapeMrkdwn(channelName)}*` : ''
          }`,
        },
      },
    ],
  });
}

/**
 * Create the dedupe row and enqueue delivery. Safe to call twice: the unique
 * message_id means the second call is ignored.
 */
export async function queueSlackReplyNotification(env, { replyId }) {
  const config = await getSlackConfig(env.DB, env);
  if (!config.enabled) return { queued: false, reason: 'disabled' };
  if (!config.token || !config.channelId) return { queued: false, reason: 'not_configured' };

  const id = crypto.randomUUID();
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO slack_notifications (id, message_id, channel_id, status)
     VALUES (?, ?, ?, 'pending')`
  )
    .bind(id, replyId, config.channelId)
    .run();
  if (Number(inserted?.meta?.changes || 0) === 0) {
    return { queued: false, reason: 'duplicate' };
  }

  if (!env.NOTIFICATION_QUEUE) {
    return { queued: false, reason: 'queue_not_bound' };
  }
  try {
    await env.NOTIFICATION_QUEUE.send({ notification_id: id });
  } catch (err) {
    await env.DB.prepare(
      `UPDATE slack_notifications SET last_error = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(String(err?.message || 'enqueue failed').slice(0, 500), id)
      .run();
    return { queued: false, reason: 'enqueue_failed' };
  }
  return { queued: true, id };
}

async function markFailure(env, row, error) {
  const attempts = Number(row.attempts || 0) + 1;
  const terminal = attempts >= MAX_ATTEMPTS;
  await env.DB.prepare(
    `UPDATE slack_notifications
       SET attempts = ?, status = ?, last_error = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(attempts, terminal ? 'failed' : 'pending', String(error || 'delivery failed').slice(0, 500), row.id)
    .run();
  return { attempts, terminal };
}

async function markTerminalFailure(env, row, error) {
  await env.DB.prepare(
    `UPDATE slack_notifications
       SET attempts = attempts + 1, status = 'failed', last_error = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(String(error || 'delivery failed').slice(0, 500), row.id)
    .run();
  return { ok: false, retry: false, error };
}

/**
 * Deliver one queued notification. Returns { retry } so the queue consumer
 * knows whether to retry with backoff or acknowledge.
 */
export async function deliverSlackNotification(env, notificationId, { fetchImpl = fetch } = {}) {
  const row = await env.DB.prepare('SELECT * FROM slack_notifications WHERE id = ?')
    .bind(notificationId)
    .first();
  if (!row) return { ok: false, retry: false, error: 'notification not found' };
  if (row.status === 'sent') return { ok: true, retry: false, skipped: 'already_sent' };

  const config = await getSlackConfig(env.DB, env);
  if (!config.enabled || !config.token || !config.channelId) {
    return markTerminalFailure(env, row, 'Slack is disabled or not configured');
  }

  const reply = await env.DB.prepare(
    `SELECT m.*, co.company_name,
            ct.full_name AS contact_name, ct.email AS contact_email
       FROM messages m
       JOIN companies co ON co.id = m.company_id
       LEFT JOIN contacts ct ON ct.id = m.contact_id
      WHERE m.id = ?`
  )
    .bind(row.message_id)
    .first();
  if (!reply) {
    return markTerminalFailure(env, row, 'Inbound reply no longer exists');
  }

  const settings = await getAppSettings(env.DB, env);
  const senderAccount = reply.sender_account_id
    ? await env.DB.prepare('SELECT from_email FROM sender_accounts WHERE id = ?')
        .bind(reply.sender_account_id)
        .first()
    : null;
  const receivingEmail =
    senderAccount?.from_email || settings.smtp_from_email || settings.smtp_user || '';

  const baseUrl = String(env.PUBLIC_WORKER_URL || env.WORKER_API_URL || '').replace(/\/+$/, '');
  const profileUrl = baseUrl
    ? `${baseUrl}/?company=${encodeURIComponent(reply.company_id)}`
    : undefined;

  const payload = buildSlackReplyPayload({
    lead: { name: reply.contact_name, email: reply.contact_email },
    reply,
    receivingEmail,
    profileUrl,
  });

  try {
    const result = await sendSlackMessage({
      token: config.token,
      channel: config.channelId,
      text: payload.text,
      blocks: payload.blocks,
      fetchImpl,
    });
    await env.DB.prepare(
      `UPDATE slack_notifications
         SET status = 'sent', attempts = attempts + 1, last_error = NULL,
             slack_ts = ?, sent_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(result.ts || null, row.id)
      .run();
    return { ok: true, retry: false, ts: result.ts };
  } catch (err) {
    const failure = await markFailure(env, row, err.message);
    return { ok: false, retry: !failure.terminal, attempts: failure.attempts, error: err.message };
  }
}

/**
 * Re-enqueue notifications that were never delivered (e.g. the initial queue
 * send failed). Called from the scheduled handler; duplicates are safe because
 * delivery is idempotent per row.
 */
export async function requeuePendingSlackNotifications(env, { olderThanMinutes = 10, limit = 25 } = {}) {
  if (!env.NOTIFICATION_QUEUE) return { requeued: 0 };
  const { results } = await env.DB.prepare(
    `SELECT id FROM slack_notifications
      WHERE status = 'pending'
        AND datetime(updated_at) <= datetime('now', ?)
      LIMIT ?`
  )
    .bind(`-${Math.max(1, Number(olderThanMinutes) || 10)} minutes`, limit)
    .all();
  let requeued = 0;
  for (const row of results || []) {
    try {
      await env.NOTIFICATION_QUEUE.send({ notification_id: row.id });
      requeued += 1;
    } catch {
      // leave it pending for the next sweep
    }
  }
  return { requeued };
}

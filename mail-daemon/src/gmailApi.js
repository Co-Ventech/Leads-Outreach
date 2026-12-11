import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { parseInboundEmail } from './imapWorker.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

const tokenCache = new Map();

function credentials(account) {
  return {
    clientId: account?.gmail?.clientId || '',
    clientSecret: account?.gmail?.clientSecret || '',
    refreshToken: account?.gmail?.refreshToken || '',
  };
}

function assertConfigured(account) {
  const { clientId, clientSecret, refreshToken } = credentials(account);
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Gmail API is not configured (GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET / GMAIL_REFRESH_TOKEN)'
    );
  }
}

/**
 * Exchange the long-lived refresh token for a short-lived access token.
 * Tokens are cached per refresh token until ~60s before expiry.
 */
export async function getAccessToken(account, { fetchImpl = fetch, forceRefresh = false } = {}) {
  assertConfigured(account);
  const { clientId, clientSecret, refreshToken } = credentials(account);
  const cacheKey = `${clientId}:${refreshToken}`;
  const cached = tokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await res.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!res.ok || !payload?.access_token) {
    const reason = payload?.error_description || payload?.error || text.slice(0, 200);
    const err = new Error(`Gmail OAuth token request failed (${res.status}): ${reason}`);
    err.status = res.status;
    throw err;
  }
  const expiresIn = Number(payload.expires_in || 3600);
  tokenCache.set(cacheKey, {
    token: payload.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  });
  return payload.access_token;
}

async function apiCall(account, path, options = {}, deps = {}) {
  const { fetchImpl = fetch } = deps;
  const token = await getAccessToken(account, deps);
  const res = await fetchImpl(`${GMAIL_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = { raw: text };
  }
  if (!res.ok) {
    const message = payload?.error?.message || payload?.error_description || text.slice(0, 200);
    const err = new Error(`Gmail API ${res.status}: ${message}`);
    err.status = res.status;
    throw err;
  }
  return payload;
}

function encodeBase64Url(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildMessageId(account) {
  const domain = String(account?.fromEmail || 'co-ventech.com').split('@')[1] || 'co-ventech.com';
  const random = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}`;
  return `<${random}@${domain}>`;
}

function buildRawMime({ fromName, fromEmail, toName, toEmail, subject, text, html, messageId }) {
  const mail = new MailComposer({
    from: fromName ? { name: fromName, address: fromEmail } : fromEmail,
    to: toName ? { name: toName, address: toEmail } : toEmail,
    subject,
    text,
    html,
    messageId,
    date: new Date(),
  });
  return new Promise((resolve, reject) => {
    mail.compile().build((err, message) => {
      if (err) reject(err);
      else resolve(message);
    });
  });
}

export async function verifyGmailAccount(account, deps = {}) {
  assertConfigured(account);
  const profile = await apiCall(account, '/profile', { method: 'GET' }, deps);
  const address = String(profile?.emailAddress || '').toLowerCase();
  const expected = String(account?.fromEmail || '').toLowerCase();
  if (expected && address && address !== expected) {
    return {
      ok: false,
      error: `Authorized Google account is ${address}, expected ${expected}`,
    };
  }
  return { ok: true, address };
}

export async function sendGmailEmail({ account, to, toName, subject, text, html }, deps = {}) {
  assertConfigured(account);
  const messageId = buildMessageId(account);
  const raw = await buildRawMime({
    fromName: account.fromName,
    fromEmail: account.fromEmail,
    toName,
    toEmail: to,
    subject,
    text,
    html,
    messageId,
  });
  const result = await apiCall(
    account,
    '/messages/send',
    {
      method: 'POST',
      body: JSON.stringify({ raw: encodeBase64Url(raw) }),
    },
    deps
  );
  return { id: result?.id || null, threadId: result?.threadId || null, messageId };
}

/**
 * List unread INBOX messages, decoded to the same shape the worker's
 * inbound-reply matcher expects.
 */
export async function listGmailInbox({ account, limit = 50 }, deps = {}) {
  assertConfigured(account);
  const params = new URLSearchParams({
    q: 'in:inbox is:unread',
    maxResults: String(Math.min(Math.max(1, Number(limit) || 50), 100)),
  });
  const listed = await apiCall(account, `/messages?${params.toString()}`, { method: 'GET' }, deps);
  const results = [];
  for (const item of listed?.messages || []) {
    const raw = await apiCall(
      account,
      `/messages/${encodeURIComponent(item.id)}?format=raw`,
      { method: 'GET' },
      deps
    );
    if (!raw?.raw) continue;
    const source = Buffer.from(
      String(raw.raw).replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    const parsed = await parseInboundEmail(source);
    results.push({ gmailId: item.id, threadId: item.threadId || null, ...parsed });
  }
  return results;
}

export async function markGmailRead({ account, gmailId }, deps = {}) {
  assertConfigured(account);
  await apiCall(
    account,
    `/messages/${encodeURIComponent(gmailId)}/modify`,
    {
      method: 'POST',
      body: JSON.stringify({ removeLabelIds: ['UNREAD'] }),
    },
    deps
  );
}

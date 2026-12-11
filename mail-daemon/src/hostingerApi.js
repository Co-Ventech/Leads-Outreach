const API_BASE = 'https://api.mail.hostinger.com';

function headers(account) {
  return {
    Authorization: `Bearer ${account.hostinger.token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function call(account, path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers: headers(account) });
  if (res.status === 204) return null;
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(`Hostinger Mail API ${res.status}: ${body?.error || text.slice(0, 200)}`);
    err.status = res.status;
    err.retryAfter = res.headers.get('retry-after');
    throw err;
  }
  return body;
}

export async function verifyHostingerAccount(account) {
  if (!account?.hostinger?.token || !account?.hostinger?.resourceId) {
    return { ok: false, error: 'Hostinger token or mailbox resource ID is missing' };
  }
  const body = await call(account, '/api/v1/me');
  const mailbox = (body?.data?.mailboxes || []).find(
    (item) => item.resourceId === account.hostinger.resourceId
  );
  if (!mailbox) return { ok: false, error: 'Mailbox resource ID not found for this token' };
  return { ok: true, address: mailbox.address };
}

export async function sendHostingerEmail({ account, to, toName, subject, text, html }) {
  if (!account?.hostinger?.token || !account?.hostinger?.resourceId) {
    throw new Error('Hostinger Mail API is not configured');
  }
  await call(account, `/api/v1/mailboxes/${encodeURIComponent(account.hostinger.resourceId)}/send`, {
    method: 'POST',
    body: JSON.stringify({
      to: [to],
      displayName: account.fromName || undefined,
      subject,
      text,
      html,
    }),
  });

  // Best-effort Message-ID lookup from Sent so replies can be threaded. If it
  // fails, the worker still matches replies by the lead's sender address.
  try {
    const sent = await call(
      account,
      `/api/v1/mailboxes/${encodeURIComponent(account.hostinger.resourceId)}/folders/INBOX.Sent/messages?page=1&perPage=10`
    );
    const list = sent?.data || [];
    const match = list.find((message) => {
      const recipients = (message.to || []).map((item) => String(item.address || '').toLowerCase());
      const sameSubject = String(message.subject || '').trim() === String(subject || '').trim();
      return sameSubject && recipients.includes(String(to || '').toLowerCase());
    });
    return { messageId: match?.messageId || null };
  } catch {
    return { messageId: null };
  }
}

export async function listHostingerInbox({ account, limit = 50 }) {
  const body = await call(
    account,
    `/api/v1/mailboxes/${encodeURIComponent(account.hostinger.resourceId)}/folders/INBOX/messages?page=1&perPage=${limit}`
  );
  return body?.data || [];
}

export async function getHostingerText({ account, uid, folder = 'INBOX' }) {
  const body = await call(
    account,
    `/api/v1/mailboxes/${encodeURIComponent(account.hostinger.resourceId)}/folders/${encodeURIComponent(
      folder
    )}/messages/${uid}/text`
  );
  return { text: body?.data?.text || body?.data?.body || body?.text || '' };
}

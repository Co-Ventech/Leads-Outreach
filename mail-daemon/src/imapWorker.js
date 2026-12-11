import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

/**
 * Parse a raw RFC-5322 message buffer and extract reply matching headers.
 */
export async function parseInboundEmail(rawSource) {
  const parsed = await simpleParser(rawSource);
  const fromEmail = parsed.from?.value?.[0]?.address || '';
  const inReplyTo = parsed.inReplyTo || null;
  const references = Array.isArray(parsed.references)
    ? parsed.references
    : parsed.references
      ? [parsed.references]
      : [];

  return {
    from_email: fromEmail,
    subject: parsed.subject || '',
    body: (parsed.text || parsed.html || '').trim(),
    smtp_message_id: parsed.messageId || null,
    inbound_message_id: parsed.messageId || null,
    in_reply_to: inReplyTo,
    references,
    received_at: (parsed.date || new Date()).toISOString(),
  };
}

/**
 * Forward parsed reply payload to Worker /api/internal/inbound-reply.
 */
export async function forwardInboundReply({ workerApiUrl, internalKey, payload, fetchImpl = fetch }) {
  const res = await fetchImpl(`${workerApiUrl.replace(/\/+$/, '')}/api/internal/inbound-reply`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${internalKey}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Failed to forward inbound reply: ${res.status}`);
  }
  return res.json();
}

/**
 * Synchronize unseen INBOX messages. Only mark a message \Seen when the Worker
 * confirms the reply was matched; unmatched messages stay unseen so they are not
 * silently swallowed.
 */
export async function syncUnseenEmails({
  client,
  workerApiUrl,
  internalKey,
  fetchImpl = fetch,
  onLog = console.log,
  warnedUnmatched = new Set(),
}) {
  const lock = await client.getMailboxLock('INBOX');
  try {
    const uids = await client.search({ seen: false });
    for (const uid of uids) {
      const msg = await client.fetchOne(uid, { source: true, uid: true });
      if (!msg?.source) continue;

      try {
        const payload = await parseInboundEmail(msg.source);
        const result = await forwardInboundReply({
          workerApiUrl,
          internalKey,
          payload,
          fetchImpl,
        });

        if (result?.matched === true && result?.ok !== false) {
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        } else if (!warnedUnmatched.has(uid)) {
          warnedUnmatched.add(uid);
          onLog(
            `[IMAP] Unmatched inbound message uid=${uid} left unseen: ${
              result?.reason || 'no matching outbound message'
            }`
          );
        }
      } catch (err) {
        onLog(`[IMAP] Failed to process inbound message uid=${uid}: ${err.message}`);
      }
    }
  } finally {
    lock.release();
  }
}

/**
 * Start continuous ImapFlow IDLE listener with fallback polling, a sync mutex,
 * and exponential-backoff reconnect on credential/network failures.
 */
export async function startImapWatcher({
  imapConfig,
  workerApiUrl,
  internalKey,
  fallbackPollMs = 15_000,
  reconnectBaseMs = 1_000,
  reconnectMaxMs = 60_000,
  onLog = console.log,
}) {
  if (!imapConfig.host || !imapConfig.user || !imapConfig.pass) {
    onLog('[IMAP] Credentials not configured — IMAP watcher disabled.');
    return { stop: async () => {} };
  }

  let stopped = false;
  let client = null;
  let timer = null;
  let isSyncing = false;
  let reconnectAttempt = 0;
  let wakeClose = null;
  const warnedUnmatched = new Set();

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const guardedSync = async () => {
    if (stopped || isSyncing || !client) return;
    isSyncing = true;
    try {
      await syncUnseenEmails({
        client,
        workerApiUrl,
        internalKey,
        onLog,
        warnedUnmatched,
      });
    } catch (err) {
      onLog('[IMAP] Sync error:', err.message);
    } finally {
      isSyncing = false;
    }
  };

  const run = async () => {
    while (!stopped) {
      try {
        client = new ImapFlow({
          host: imapConfig.host,
          port: Number(imapConfig.port || 993),
          secure: imapConfig.secure !== false,
          auth: {
            user: imapConfig.user,
            pass: imapConfig.pass,
          },
          logger: false,
        });

        client.on('error', (err) => {
          onLog('[IMAP] Connection error:', err.message);
        });

        await client.connect();
        reconnectAttempt = 0;
        if (stopped) break;

        const closed = new Promise((resolve) => {
          wakeClose = resolve;
          client.once('close', resolve);
          client.once('error', resolve);
        });

        onLog('[IMAP] Connected to INBOX; starting IDLE + fallback poll.');
        await guardedSync();
        if (stopped) break;

        client.on('exists', () => {
          guardedSync();
        });

        timer = setInterval(() => {
          guardedSync();
        }, fallbackPollMs);

        await closed;
        wakeClose = null;
      } catch (err) {
        onLog('[IMAP] Connection attempt failed:', err.message);
      } finally {
        clearInterval(timer);
        timer = null;
        wakeClose = null;
        const dyingClient = client;
        client = null;
        if (dyingClient) {
          await dyingClient.logout().catch(() => {});
        }
      }

      if (stopped) break;

      reconnectAttempt += 1;
      const delay = Math.min(
        reconnectBaseMs * 2 ** Math.min(reconnectAttempt - 1, 10),
        reconnectMaxMs
      );
      onLog(`[IMAP] Reconnecting in ${delay}ms (attempt ${reconnectAttempt})...`);
      await sleep(delay);
    }
  };

  run().catch((err) => {
    onLog('[IMAP] Watcher stopped unexpectedly:', err.message);
  });

  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      timer = null;
      if (wakeClose) wakeClose();
      const activeClient = client;
      client = null;
      if (activeClient) {
        await activeClient.logout().catch(() => {});
      }
    },
  };
}

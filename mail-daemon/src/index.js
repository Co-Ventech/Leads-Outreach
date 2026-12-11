import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSmtpTransport, processDueEmailsOnce } from './smtpWorker.js';
import { startImapWatcher } from './imapWorker.js';
import {
  verifyHostingerAccount,
  listHostingerInbox,
  getHostingerText,
} from './hostingerApi.js';
import {
  verifyGmailAccount,
  listGmailInbox,
  markGmailRead,
} from './gmailApi.js';
import {
  configFromEnv,
  fetchMailConfig,
  imapConnectionKey,
  isSmtpConfigured,
} from './mailConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const workerApiUrl = process.env.WORKER_API_URL || 'http://localhost:8787';
const internalKey = process.env.INTERNAL_WORKER_KEY || 'coventech-internal-daemon-key';
const publicWorkerUrl = process.env.PUBLIC_WORKER_URL || workerApiUrl;
const pollIntervalMs = Number(process.env.POLL_INTERVAL_MS || 5000);
const fallbackPollMs = Number(process.env.IMAP_FALLBACK_POLL_MS || 15000);
const imapReconnectBaseMs = Number(process.env.IMAP_RECONNECT_BASE_MS || 1000);
const imapReconnectMaxMs = Number(process.env.IMAP_RECONNECT_MAX_MS || 60000);
const hostingerPollMs = Number(process.env.HOSTINGER_POLL_MS || 60000);
const gmailPollMs = Number(process.env.GMAIL_POLL_MS || 60000);

let currentConfig = configFromEnv(process.env);
let transports = new Map();
let imapHandle = { stop: async () => {} };
let currentImapKey = null;
let currentAccountsKey = null;
let verifiedKeys = new Set();
const hostingerSeen = new Set();

function buildTransports(config) {
  const next = new Map();
  for (const account of config.accounts || []) {
    if (account.provider !== 'SMTP' || !account.smtp) continue;
    next.set(
      account.id,
      createSmtpTransport({
        smtpHost: account.smtp.host,
        smtpPort: account.smtp.port,
        smtpSecure: account.smtp.secure,
        smtpUser: account.smtp.user,
        smtpPass: account.smtp.pass,
      })
    );
  }
  return next;
}

async function reportStatus(account, ok, error = null) {
  try {
    await fetch(`${workerApiUrl.replace(/\/+$/, '')}/api/internal/mail-account-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${internalKey}`,
      },
      body: JSON.stringify({ account_id: account.id, ok, error }),
    });
  } catch (err) {
    console.error('[Mail Daemon] Could not report account status:', err.message);
  }
}

async function verifyAccount(account) {
  const key = `${account.id}:${account.provider}:${
    account.provider === 'HOSTINGER_API'
      ? account.hostinger?.resourceId
      : account.provider === 'GMAIL_API'
        ? account.fromEmail
        : account.smtp?.user
  }`;
  if (verifiedKeys.has(key) && !account.verifyRequested) return;
  try {
    if (account.provider === 'HOSTINGER_API') {
      const result = await verifyHostingerAccount(account);
      await reportStatus(account, result.ok, result.error || null);
      if (result.ok) verifiedKeys.add(key);
    } else if (account.provider === 'GMAIL_API') {
      const result = await verifyGmailAccount(account);
      await reportStatus(account, result.ok, result.error || null);
      if (result.ok) verifiedKeys.add(key);
    } else {
      const transport = transports.get(account.id);
      if (!transport) throw new Error('SMTP transport missing');
      await transport.verify();
      await reportStatus(account, true, null);
      verifiedKeys.add(key);
    }
  } catch (err) {
    await reportStatus(account, false, err.message);
  }
}

async function applyMailConfig(nextConfig) {
  if (nextConfig.accountsKey !== currentAccountsKey) {
    transports = buildTransports(nextConfig);
    currentAccountsKey = nextConfig.accountsKey;
  }

  const smtpAccount = (nextConfig.accounts || []).find(
    (account) => account.provider === 'SMTP' && account.imap?.host
  );
  const imap = smtpAccount?.imap || null;
  const nextImapKey = imap ? imapConnectionKey({ imap }) : 'none';
  if (nextImapKey !== currentImapKey) {
    await imapHandle.stop().catch(() => {});
    currentImapKey = nextImapKey;
    imapHandle = { stop: async () => {} };
    if (imap) {
      try {
        imapHandle = await startImapWatcher({
          imapConfig: {
            host: imap.host,
            port: imap.port,
            secure: imap.secure,
            user: imap.user,
            pass: imap.pass,
          },
          workerApiUrl,
          internalKey,
          fallbackPollMs,
          reconnectBaseMs: imapReconnectBaseMs,
          reconnectMaxMs: imapReconnectMaxMs,
        });
      } catch (err) {
        console.error('[IMAP] Failed to start watcher:', err.message);
        imapHandle = { stop: async () => {} };
      }
    }
  }

  currentConfig = nextConfig;
  for (const account of nextConfig.accounts || []) {
    await verifyAccount(account);
  }
}

let configRefreshInFlight = null;
let hasLoadedRemoteConfig = false;
async function refreshConfig() {
  if (configRefreshInFlight) return configRefreshInFlight;

  configRefreshInFlight = (async () => {
    const nextConfig = await fetchMailConfig({
      workerApiUrl,
      internalKey,
      env: process.env,
    });
    if (nextConfig.configError) {
      console.error('[Mail Daemon] Config fetch failed:', nextConfig.configError);
      if (hasLoadedRemoteConfig) {
        return currentConfig;
      }
    } else {
      hasLoadedRemoteConfig = true;
    }
    await applyMailConfig(nextConfig);
    return nextConfig;
  })();

  try {
    return await configRefreshInFlight;
  } catch (err) {
    console.error('[Mail Daemon] Config refresh error:', err.message);
    return currentConfig;
  } finally {
    configRefreshInFlight = null;
  }
}

let smtpCycleRunning = false;
let smtpWarningLogged = false;

const runSmtpLoop = async () => {
  if (smtpCycleRunning) return;
  smtpCycleRunning = true;
  try {
    await refreshConfig();
    const activeConfig = currentConfig;
    const smtpAccounts = (activeConfig.accounts || []).filter((a) => a.provider === 'SMTP');
    const dispatchAccounts = (activeConfig.accounts || []).filter((a) =>
      ['SMTP', 'HOSTINGER_API', 'GMAIL_API'].includes(a.provider)
    );
    if (!dispatchAccounts.length && !isSmtpConfigured(activeConfig)) {
      if (!smtpWarningLogged) {
        console.warn('No sending accounts configured — skipping dispatch');
        smtpWarningLogged = true;
      }
      return;
    }
    smtpWarningLogged = false;
    const sent = await processDueEmailsOnce({
      workerApiUrl,
      internalKey,
      publicWorkerUrl,
      fromName: activeConfig.smtp.fromName,
      fromEmail: activeConfig.smtp.fromEmail,
      transport: transports.get(smtpAccounts[0]?.id),
      accounts: activeConfig.accounts || [],
      transports,
      dailyCap: activeConfig.dailyCap,
      minDelayMs: activeConfig.minDelayMs,
      maxDelayMs: activeConfig.maxDelayMs,
    });
    if (sent.length > 0) {
      console.log(`[SMTP] Dispatched ${sent.length} queued emails:`, sent);
    }
  } catch (err) {
    console.error('[SMTP] Poll cycle error:', err.message);
  } finally {
    smtpCycleRunning = false;
  }
};

let hostingerCycleRunning = false;
async function pollHostingerReplies() {
  if (hostingerCycleRunning) return;
  hostingerCycleRunning = true;
  try {
    const accounts = (currentConfig.accounts || []).filter(
      (account) => account.provider === 'HOSTINGER_API' && account.hostinger?.token
    );
    for (const account of accounts) {
      const messages = await listHostingerInbox({ account, limit: 50 });
      for (const message of messages.filter((item) => item.unseen)) {
        const key = message.messageId || `${account.id}:${message.uid}`;
        if (hostingerSeen.has(key)) continue;
        let body = '';
        try {
          const text = await getHostingerText({ account, uid: message.uid });
          body = text.text || '';
        } catch {
          body = '';
        }
        const res = await fetch(`${workerApiUrl.replace(/\/+$/, '')}/api/internal/inbound-reply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${internalKey}`,
          },
          body: JSON.stringify({
            from_email: message.from?.address || '',
            subject: message.subject || '',
            body,
            smtp_message_id: message.messageId || null,
            inbound_message_id: message.messageId || `${account.id}-${message.uid}`,
            in_reply_to: message.inReplyTo || null,
            references: message.inReplyTo ? [message.inReplyTo] : [],
            received_at: message.date || new Date().toISOString(),
          }),
        });
        if (res.ok) hostingerSeen.add(key);
      }
    }
  } catch (err) {
    console.error('[Hostinger] Reply poll error:', err.message);
  } finally {
    hostingerCycleRunning = false;
  }
}

let gmailCycleRunning = false;
const gmailSeen = new Set();
const gmailWarned = new Set();

async function pollGmailReplies() {
  if (gmailCycleRunning) return;
  gmailCycleRunning = true;
  try {
    const accounts = (currentConfig.accounts || []).filter(
      (account) => account.provider === 'GMAIL_API' && account.gmail?.refreshToken
    );
    for (const account of accounts) {
      const messages = await listGmailInbox({ account, limit: 50 });
      for (const message of messages) {
        const key = message.gmailId;
        if (gmailSeen.has(key)) continue;

        const res = await fetch(`${workerApiUrl.replace(/\/+$/, '')}/api/internal/inbound-reply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${internalKey}`,
          },
          body: JSON.stringify({
            from_email: message.from_email,
            subject: message.subject,
            body: message.body,
            smtp_message_id: message.smtp_message_id,
            inbound_message_id: message.inbound_message_id,
            in_reply_to: message.in_reply_to,
            references: message.references,
            received_at: message.received_at,
          }),
        });
        if (!res.ok) continue;

        const result = await res.json().catch(() => ({}));
        if (result?.matched === true && result?.ok !== false) {
          await markGmailRead({ account, gmailId: message.gmailId }).catch((err) => {
            console.error('[Gmail] Could not mark message read:', err.message);
          });
          gmailSeen.add(key);
        } else if (!gmailWarned.has(key)) {
          gmailWarned.add(key);
          console.log(
            `[Gmail] Unmatched inbound message ${key} left unread: ${
              result?.reason || 'no matching outbound message'
            }`
          );
        }
      }
    }
  } catch (err) {
    console.error('[Gmail] Reply poll error:', err.message);
  } finally {
    gmailCycleRunning = false;
  }
}

await refreshConfig();
console.log(
  `[Mail Daemon] Started (worker=${workerApiUrl}, accounts=${(currentConfig.accounts || []).length}, smtpConfigured=${isSmtpConfigured(
    currentConfig
  )}, imapConfigured=${Boolean(currentConfig.imap.host && currentConfig.imap.user)}, gmailApi=${(currentConfig.accounts || []).filter(
    (a) => a.provider === 'GMAIL_API'
  ).length})`
);
runSmtpLoop();

const smtpTimer = setInterval(runSmtpLoop, pollIntervalMs);
const configTimer = setInterval(() => {
  refreshConfig().catch((err) => console.error('[Mail Daemon] Config timer error:', err.message));
}, pollIntervalMs);
const hostingerTimer = setInterval(() => {
  pollHostingerReplies().catch(() => {});
}, hostingerPollMs);
const gmailTimer = setInterval(() => {
  pollGmailReplies().catch(() => {});
}, gmailPollMs);
pollGmailReplies().catch(() => {});

process.on('SIGINT', async () => {
  clearInterval(smtpTimer);
  clearInterval(configTimer);
  clearInterval(hostingerTimer);
  clearInterval(gmailTimer);
  await imapHandle.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  clearInterval(smtpTimer);
  clearInterval(configTimer);
  clearInterval(hostingerTimer);
  clearInterval(gmailTimer);
  await imapHandle.stop();
  process.exit(0);
});

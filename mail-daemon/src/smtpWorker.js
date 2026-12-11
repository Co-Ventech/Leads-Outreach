import nodemailer from 'nodemailer';
import { sendHostingerEmail } from './hostingerApi.js';
import { sendGmailEmail } from './gmailApi.js';

/**
 * Build HTML body with the 1x1 tracking pixel injected.
 */
export function injectTrackingPixel(bodyText = '', publicWorkerUrl = 'http://localhost:8787', messageId) {
  const escaped = String(bodyText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');

  const base = String(publicWorkerUrl || 'http://localhost:8787').replace(/\/+$/, '');
  const pixelUrl = `${base}/api/pixel/${encodeURIComponent(messageId)}.gif`;

  return `<!doctype html><html><body style="font-family:sans-serif;font-size:14px;line-height:1.5;color:#111827;">${escaped}<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;" /></body></html>`;
}

export function createSmtpTransport(config) {
  return nodemailer.createTransport({
    host: config.smtpHost,
    port: Number(config.smtpPort || 587),
    secure: Boolean(config.smtpSecure),
    auth: {
      user: config.smtpUser,
      pass: config.smtpPass,
    },
  });
}

export function sanitizeHeaderName(value) {
  return String(value || '')
    .replace(/[\r\n"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll Worker /api/internal/outbound-due, send due emails with 1x1 pixel, and report smtp_message_id.
 */
export async function processDueEmailsOnce({
  workerApiUrl,
  internalKey,
  publicWorkerUrl,
  fromName = 'Co-Ventech Outreach',
  fromEmail = 'outreach@coventech.io',
  transport,
  accounts = [],
  transports = new Map(),
  dailyCap = null,
  sentTodayOverride = null,
  minDelayMs = 60_000,
  maxDelayMs = 120_000,
  randomFn = Math.random,
  sleepFn = defaultSleep,
  fetchImpl = fetch,
}) {
  const res = await fetchImpl(
    `${workerApiUrl.replace(/\/+$/, '')}/api/internal/outbound-due`,
    {
      headers: { Authorization: `Bearer ${internalKey}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch outbound-due: ${res.status}`);
  }

  const payload = await res.json();
  const due = Array.isArray(payload.due) ? payload.due : [];
  const parsedCap = Number(payload.daily_cap ?? dailyCap ?? 40);
  const parsedSentToday = Number(payload.sent_today ?? sentTodayOverride ?? 0);
  const effectiveDailyCap = Number.isFinite(parsedCap) ? parsedCap : 40;
  const sentToday = Number.isFinite(parsedSentToday) ? parsedSentToday : 0;
  const remaining = Math.max(0, effectiveDailyCap - sentToday);
  const toProcess = due.slice(0, remaining);
  const sentResults = [];
  const failures = [];
  let liveSentCount = 0;

  const safeFromName = sanitizeHeaderName(fromName) || 'Co-Ventech Outreach';
  const minDelay = Math.max(0, Number(minDelayMs) || 0);
  const maxDelay = Math.max(minDelay, Number(maxDelayMs) || 0);

  for (const msg of toProcess) {
    const toEmail = String(msg.to_email || '').replace(/[\r\n]/g, '').trim();
    if (!toEmail) continue;

    if (liveSentCount > 0) {
      const jitterMs = Math.max(
        minDelay,
        Math.min(maxDelay, Math.floor(minDelay + randomFn() * (maxDelay - minDelay + 1)))
      );
      if (jitterMs > 0) {
        await sleepFn(jitterMs);
      }
    }

    const account =
      accounts.find((item) => item.id === msg.sender_account_id) || accounts[0] || null;
    const accountFromName = sanitizeHeaderName(account?.fromName || safeFromName) || safeFromName;
    const accountFromEmail = account?.fromEmail || fromEmail;
    const html = injectTrackingPixel(msg.body, publicWorkerUrl, msg.id);
    const safeToName = sanitizeHeaderName(msg.to_name);
    const safeSubject = String(msg.subject || 'Following up').replace(/[\r\n]+/g, ' ').trim();
    let smtpMessageId = null;

    // A single provider error must not abort the rest of the batch. The message
    // stays claimed and is requeued by the Worker after the stale-claim window.
    try {
      if (account?.provider === 'GMAIL_API') {
        const result = await sendGmailEmail({
          account,
          to: toEmail,
          toName: safeToName,
          subject: safeSubject || 'Following up',
          text: msg.body,
          html,
        });
        smtpMessageId = result?.messageId || `<${msg.id}@gmail.local>`;
      } else if (account?.provider === 'HOSTINGER_API') {
        const result = await sendHostingerEmail({
          account,
          to: toEmail,
          toName: safeToName,
          subject: safeSubject || 'Following up',
          text: msg.body,
          html,
        });
        smtpMessageId = result?.messageId || `<${msg.id}@hostinger.local>`;
      } else {
        const accountTransport = account ? transports.get(account.id) : transport;
        if (!accountTransport) {
          throw new Error(`No SMTP transport configured for account ${account?.id || 'default'}`);
        }
        const info = await accountTransport.sendMail({
          from: `"${accountFromName}" <${accountFromEmail}>`,
          to: safeToName ? { name: safeToName, address: toEmail } : toEmail,
          subject: safeSubject || 'Following up',
          text: msg.body,
          html,
        });
        smtpMessageId = info.messageId || `<${msg.id}@coventech.local>`;
      }
    } catch (err) {
      failures.push({ message_id: msg.id, account_id: account?.id || null, error: err.message });
      console.error(`[SMTP] Send failed for ${msg.id}: ${err.message}`);
      continue;
    }

    // Retry confirmation: the email is already out, so a confirm error must not
    // cause a re-send. Leaving it claimed lets the stale-claim sweep requeue it
    // only as a last resort.
    let confirmed = false;
    for (let attempt = 1; attempt <= 3 && !confirmed; attempt += 1) {
      try {
        const confirmRes = await fetchImpl(
          `${workerApiUrl.replace(/\/+$/, '')}/api/internal/outbound-sent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${internalKey}`,
            },
            body: JSON.stringify({
              message_id: msg.id,
              smtp_message_id: smtpMessageId,
              sent_at: new Date().toISOString(),
              sender_account_id: account?.id || null,
            }),
          }
        );
        confirmed = confirmRes.ok;
      } catch (err) {
        confirmed = false;
      }
      if (!confirmed && attempt < 3) await sleepFn(2000);
    }

    if (!confirmed) {
      failures.push({ message_id: msg.id, account_id: account?.id || null, error: 'confirm failed' });
      console.error(`[SMTP] Sent ${msg.id} but confirmation failed; not resending.`);
      continue;
    }

    liveSentCount += 1;
    sentResults.push({
      message_id: msg.id,
      smtp_message_id: smtpMessageId,
      account_id: account?.id || null,
    });
  }

  if (failures.length) {
    console.error(`[SMTP] ${failures.length} message(s) failed this cycle and were left for retry.`);
  }
  sentResults.failures = failures;

  return sentResults;
}

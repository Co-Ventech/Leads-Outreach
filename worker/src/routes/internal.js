import { Hono } from 'hono';
import { getAppSettings } from '../db/client.js';
import { daemonAccounts, accountSentCounts } from '../services/senderAccounts.js';
import { queueSlackReplyNotification } from '../services/slack.js';
import { timingSafeEqualString } from '../utils/secureCompare.js';
import {
  STEP_OFFSET_DAYS,
  addDaysWindow,
  parseRegionTimezones,
  resolveTimezone,
} from '../utils/schedule.js';

/** Delivery Status Notification / bounce detection for inbound mail. */
export function isBounceNotification({ from_email, subject, body } = {}) {
  const from = String(from_email || '').toLowerCase().trim();
  const local = from.split('@')[0];
  const subjectText = String(subject || '');
  const bodyText = String(body || '').slice(0, 4000);
  const daemonSender =
    /^(mailer-daemon|postmaster|mail-daemon|no-?reply)$/.test(local) ||
    from.includes('mailer-daemon') ||
    from.includes('postmaster');
  const dsnSubject =
    /delivery status notification|undeliverable|mail delivery failed|delivery failure|returned mail|failure notice|delivery has failed/i.test(
      subjectText
    );
  const dsnBody =
    /action:\s*failed|status:\s*5\.\d+\.\d+|diagnostic-code:\s*smtp|address not found|couldn'?t be found|recipient address rejected|user unknown/i.test(
      bodyText
    );
  return (daemonSender && (dsnSubject || dsnBody)) || (dsnSubject && dsnBody);
}

export function createInternalRouter() {
  const app = new Hono();

  // Internal Bearer key auth middleware. Fail closed when the secret is not
  // configured; never fall back to a value from source control.
  app.use('*', async (c, next) => {
    const expectedKey = c.env.INTERNAL_WORKER_KEY || '';
    const authHeader = c.req.header('authorization') || '';
    if (!expectedKey || !timingSafeEqualString(authHeader, `Bearer ${expectedKey}`)) {
      return c.json({ error: 'Unauthorized internal daemon request' }, 401);
    }
    await next();
  });

  /**
   * Active mail daemon configuration. Internal-only so raw SMTP/IMAP passwords
   * are never returned by the browser-facing settings endpoint.
   */
  app.get('/mail-config', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT key, value FROM app_settings').all();
    const dbSettings = new Map((results || []).map((row) => [row.key, row.value]));

    const readSetting = (settingKey, envKey, fallback) => {
      const dbValue = dbSettings.get(settingKey);
      if (dbValue !== undefined && dbValue !== null && String(dbValue).trim() !== '') {
        return { value: String(dbValue), configured: true };
      }
      const envValue = c.env[envKey];
      if (envValue !== undefined && envValue !== null && String(envValue).trim() !== '') {
        return { value: String(envValue), configured: true };
      }
      return { value: String(fallback), configured: false };
    };
    const asBool = (value) => String(value).toLowerCase() === 'true';

    const smtpHost = readSetting('smtp_host', 'SMTP_HOST', 'smtp.example.com');
    const smtpPort = readSetting('smtp_port', 'SMTP_PORT', '587');
    const smtpSecure = readSetting('smtp_secure', 'SMTP_SECURE', 'false');
    const smtpUser = readSetting('smtp_user', 'SMTP_USER', '');
    const smtpPass = readSetting('smtp_pass', 'SMTP_PASS', '');
    const smtpFromName = readSetting('smtp_from_name', 'SMTP_FROM_NAME', 'Co-Ventech Outreach');
    const smtpFromEmail = readSetting('smtp_from_email', 'SMTP_FROM_EMAIL', 'outreach@coventech.example');
    const imapHost = readSetting('imap_host', 'IMAP_HOST', 'imap.example.com');
    const imapPort = readSetting('imap_port', 'IMAP_PORT', '993');
    const imapSecure = readSetting('imap_secure', 'IMAP_SECURE', 'true');
    const imapUser = readSetting('imap_user', 'IMAP_USER', '');
    const imapPass = readSetting('imap_pass', 'IMAP_PASS', '');
    const dailyCap = readSetting('daily_send_cap', 'DAILY_SEND_CAP', '40');
    const minDelay = readSetting('min_delay_sec', 'MIN_DELAY_SEC', '60');
    const maxDelay = readSetting('max_delay_sec', 'MAX_DELAY_SEC', '120');

    c.header('Cache-Control', 'no-store');
    return c.json({
      smtp_host: smtpHost.value,
      smtp_port: smtpPort.value,
      smtp_secure: asBool(smtpSecure.value),
      smtp_user: smtpUser.value,
      smtp_pass: smtpPass.value,
      from_name: smtpFromName.value,
      from_email: smtpFromEmail.value,
      imap_host: imapHost.value,
      imap_port: imapPort.value,
      imap_secure: asBool(imapSecure.value),
      imap_user: imapUser.value,
      imap_pass: imapPass.value,
      daily_send_cap: dailyCap.value,
      min_delay_sec: minDelay.value,
      max_delay_sec: maxDelay.value,
      accounts: await daemonAccounts(c.env.DB, c.env),
      configured: {
        smtp_host: smtpHost.configured,
        smtp_port: smtpPort.configured,
        smtp_secure: smtpSecure.configured,
        smtp_user: smtpUser.configured,
        smtp_pass: smtpPass.configured,
        from_name: smtpFromName.configured,
        from_email: smtpFromEmail.configured,
        imap_host: imapHost.configured,
        imap_port: imapPort.configured,
        imap_secure: imapSecure.configured,
        imap_user: imapUser.configured,
        imap_pass: imapPass.configured,
        daily_send_cap: dailyCap.configured,
        min_delay_sec: minDelay.configured,
        max_delay_sec: maxDelay.configured,
      },
    });
  });

  /**
   * Daemon reports SMTP/IMAP/API verification status for a sender account.
   */
  app.post('/mail-account-status', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!body.account_id) return c.json({ error: 'account_id is required' }, 400);
    const ok = body.ok === true;
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE sender_accounts
       SET last_verified_at = ?, last_error = ?, verify_requested = 0, updated_at = ?
       WHERE id = ?`
    )
      .bind(ok ? now : null, ok ? null : String(body.error || 'Verification failed').slice(0, 500), now, body.account_id)
      .run();
    return c.json({ ok: true });
  });

  /**
   * Fetch due QUEUED outbound emails whose scheduled_send_at <= now, respecting daily cap.
   */
  app.get('/outbound-due', async (c) => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const dayStart = `${today}T00:00:00.000Z`;
    const dayEnd = new Date(new Date(dayStart).getTime() + 24 * 60 * 60 * 1000).toISOString();
    const settings = await getAppSettings(c.env.DB, c.env);
    const dailyCap = Number(settings.daily_send_cap || 30);
    const lsaPaused = String(settings.lsa_paused).toLowerCase() === 'true';

    // Requeue stale claims: a daemon may crash or a provider may error between
    // claim and confirmation. Without this a message stays SENDING forever and
    // is never retried. 30 minutes is well beyond one dispatch cycle.
    const staleCutoff = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    await c.env.DB.prepare(
      `UPDATE messages
       SET status = 'QUEUED', claimed_at = NULL
       WHERE status = 'SENDING' AND claimed_at IS NOT NULL AND claimed_at < ?`
    )
      .bind(staleCutoff)
      .run();

    const { results: accountRows } = await c.env.DB.prepare(
      'SELECT id, daily_cap, active FROM sender_accounts'
    ).all();
    const accountCaps = new Map(
      (accountRows || []).map((row) => [row.id, { cap: Number(row.daily_cap || 15), active: Number(row.active) === 1 }])
    );
    const accountCounts = await accountSentCounts(c.env.DB, now);

    const sentTodayRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM messages
       WHERE channel = 'EMAIL' AND direction = 'OUTBOUND'
       AND sent_at >= ? AND sent_at < ?`
    )
      .bind(dayStart, dayEnd)
      .first();

    const sentToday = Number(sentTodayRow?.cnt || 0);
    const remaining = Math.max(0, dailyCap - sentToday);
    if (remaining === 0) {
      return c.json({ due: [], daily_cap_reached: true, sent_today: sentToday, daily_cap: dailyCap });
    }

    const { results: candidates } = await c.env.DB.prepare(
      `SELECT m.*, ct.email AS to_email, ct.full_name AS to_name, co.company_name, co.is_flat_lead
       FROM messages m
       JOIN contacts ct ON ct.id = m.contact_id
       JOIN companies co ON co.id = m.company_id
       WHERE m.channel = 'EMAIL'
         AND m.direction = 'OUTBOUND'
         AND m.status = 'QUEUED'
         AND m.claimed_at IS NULL
         AND m.cancelled_at IS NULL
         AND (? = 0 OR co.is_flat_lead = 0)
         AND (m.sender_account_id IS NULL OR EXISTS (
           SELECT 1 FROM sender_accounts sa WHERE sa.id = m.sender_account_id AND sa.active = 1
         ))
         AND (m.experiment_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM experiments e WHERE e.id = m.experiment_id AND e.status = 'paused'
         ))
         AND (m.scheduled_send_at IS NULL OR m.scheduled_send_at <= ?)
       ORDER BY m.scheduled_send_at ASC
       LIMIT ?`
    )
      .bind(lsaPaused ? 1 : 0, now.toISOString(), Math.min(remaining, 10))
      .all();

    // Atomic per-row claim: only one poller can change QUEUED + unclaimed to claimed.
    const claimToken = now.toISOString();
    const claimedIds = [];
    const accountHeld = [];
    const claimedAccount = new Map();
    // Messages without an assigned account fall back to the first active
    // account instead of the old hardcoded (now paused) gmail account.
    const fallbackAccountId =
      (accountRows || []).find((row) => Number(row.active) === 1)?.id || null;
    for (const candidate of candidates || []) {
      const accountId = candidate.sender_account_id || fallbackAccountId;
      if (!accountId) {
        accountHeld.push({ id: candidate.id, account_id: null, reason: 'no_active_account' });
        continue;
      }
      const account = accountCaps.get(accountId) || { cap: 15, active: true };
      if (!account.active || (accountCounts.get(accountId) || 0) >= account.cap) {
        accountHeld.push({ id: candidate.id, account_id: accountId, reason: !account.active ? 'account_paused' : 'account_cap_reached' });
        continue;
      }
      let claimResult;
      try {
        claimResult = await c.env.DB.prepare(
          `UPDATE messages
           SET status = 'SENDING', claimed_at = ?
           WHERE id = ? AND status = 'QUEUED' AND claimed_at IS NULL`
        )
          .bind(claimToken, candidate.id)
          .run();
      } catch (err) {
        // Older local/D1 databases may have the pre-SENDING CHECK constraint.
        // claimed_at alone still provides the atomic lock there.
        if (!/check constraint/i.test(String(err?.message || ''))) throw err;
        claimResult = await c.env.DB.prepare(
          `UPDATE messages
           SET claimed_at = ?
           WHERE id = ? AND status = 'QUEUED' AND claimed_at IS NULL`
        )
          .bind(claimToken, candidate.id)
          .run();
      }
      if (Number(claimResult?.meta?.changes || 0) > 0) {
        claimedIds.push(candidate.id);
        claimedAccount.set(candidate.id, accountId);
        accountCounts.set(accountId, (accountCounts.get(accountId) || 0) + 1);
      }
    }

    if (claimedIds.length === 0) {
      return c.json({ due: [], sent_today: sentToday, daily_cap: dailyCap });
    }

    const { results } = await c.env.DB.prepare(
      `SELECT m.*, ct.email AS to_email, ct.full_name AS to_name, co.company_name, co.is_flat_lead
       FROM messages m
       JOIN contacts ct ON ct.id = m.contact_id
       JOIN companies co ON co.id = m.company_id
       WHERE m.id IN (${claimedIds.map(() => '?').join(',')})
       ORDER BY m.scheduled_send_at ASC`
    )
      .bind(...claimedIds)
      .all();

    const flatDryRun =
      String(settings.dry_run).toLowerCase() === 'true' ||
      !(String(settings.lsa_live_batch_approved).toLowerCase() === 'true');
    const testInbox = settings.smtp_user || c.env.SMTP_USER || '';
    const due = (results || []).map((row) => {
      const accountId = claimedAccount.get(row.id) || row.sender_account_id || null;
      const base = accountId && accountId !== row.sender_account_id
        ? { ...row, sender_account_id: accountId }
        : row;
      if (!row.is_flat_lead || !flatDryRun || !testInbox) return base;
      return { ...base, to_email: testInbox, to_name: `${row.to_name || 'Lead'} (DRY RUN)` };
    });

    return c.json({
      due,
      held: accountHeld.slice(0, 50),
      dry_run: flatDryRun,
      sent_today: sentToday,
      daily_cap: dailyCap,
    });
  });

  /**
   * Confirm SMTP dispatch from Node.js mail daemon and store smtp_message_id.
   */
  app.post('/outbound-sent', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!body.message_id) {
      return c.json({ error: 'message_id is required' }, 400);
    }

    const existing = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?')
      .bind(body.message_id)
      .first();
    if (!existing) {
      return c.json({ error: 'Message not found' }, 404);
    }
    if (!['QUEUED', 'SENDING'].includes(existing.status)) {
      return c.json(
        { error: `Cannot confirm dispatch for message with status ${existing.status}` },
        409
      );
    }

    const sentAt = body.sent_at || new Date().toISOString();
    const updateResult = await c.env.DB.prepare(
      `UPDATE messages
       SET status = 'SENT', smtp_message_id = ?, sent_at = ?, sender_account_id = COALESCE(?, sender_account_id)
       WHERE id = ? AND status IN ('QUEUED', 'SENDING')`
    )
      .bind(body.smtp_message_id || null, sentAt, body.sender_account_id || null, body.message_id)
      .run();

    if (Number(updateResult?.meta?.changes || 0) === 0) {
      return c.json({ error: 'Message is no longer eligible for dispatch confirmation' }, 409);
    }

    if (existing.experiment_id && existing.step === 'INITIAL') {
      await c.env.DB.prepare(
        `UPDATE experiment_assignments
         SET initial_send_status = 'SENT', initial_sent_at = ?
         WHERE experiment_id = ? AND lead_id = ?`
      )
        .bind(sentAt, existing.experiment_id, existing.company_id)
        .run();
    }

    // Re-anchor pending follow-ups to the real INITIAL send time so a cap delay
    // does not shift the +7/+14/+21 day cadence.
    if (existing.step === 'INITIAL' && existing.channel === 'EMAIL') {
      const company = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?')
        .bind(existing.company_id)
        .first();
      const settings = await getAppSettings(c.env.DB, c.env);
      const timezone = company
        ? resolveTimezone(company, parseRegionTimezones(settings.send_region_timezones))
        : null;
      if (timezone) {
        const hour = Number(settings.send_hour_local || 11);
        const minute = Number(settings.send_minute_local || 0);
        const windowMinutes = Number(settings.send_window_minutes || 10);
        const { results: pending } = await c.env.DB.prepare(
          `SELECT id, step FROM messages
           WHERE contact_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
             AND step IN ('FU_3D', 'FU_7D', 'FU_14D', 'FU_21D')
             AND status = 'QUEUED' AND cancelled_at IS NULL`
        )
          .bind(existing.contact_id)
          .all();
        for (const row of pending || []) {
          const scheduled = addDaysWindow({
            baseIso: sentAt,
            days: STEP_OFFSET_DAYS[row.step] ?? 7,
            timezone,
            hour,
            minute,
            windowMinutes,
          });
          await c.env.DB.prepare(
            `UPDATE messages SET scheduled_send_at = ? WHERE id = ? AND status = 'QUEUED'`
          )
            .bind(scheduled, row.id)
            .run();
        }
      }
    }

    return c.json({ ok: true, message_id: body.message_id, smtp_message_id: body.smtp_message_id });
  });

  /**
   * Receive matched inbound reply from Node.js IMAP daemon.
   * Matches via in_reply_to / references against smtp_message_id, or falls back to sender email.
   */
  app.post('/inbound-reply', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const inboundMessageId = body.inbound_message_id || body.smtp_message_id || null;
    const inboundIdCandidates = [
      ...new Set([body.inbound_message_id, body.smtp_message_id].filter(Boolean)),
    ];

    // Idempotency: retries after a successful insert (or an IMAP reconnect before
    // the seen flag was committed) must not throw a UNIQUE constraint error.
    for (const candidateId of inboundIdCandidates) {
      const duplicate = await c.env.DB.prepare(
        `SELECT id, company_id, contact_id, cycle_number
         FROM messages
         WHERE direction = 'INBOUND' AND smtp_message_id = ?
         LIMIT 1`
      )
        .bind(candidateId)
        .first();
      if (duplicate) {
        return c.json({
          ok: true,
          matched: true,
          duplicate: true,
          duplicate_ignored: true,
          reply_message_id: duplicate.id,
          parent_message_id: null,
        });
      }
    }

    const refs = []
      .concat(body.in_reply_to ? [body.in_reply_to] : [])
      .concat(Array.isArray(body.references) ? body.references : [])
      .map((r) => String(r).trim())
      .filter(Boolean);

    let parentMsg = null;

    for (const ref of refs) {
      const normalizedRef = ref.replace(/^<|>$/g, '');
      parentMsg = await c.env.DB.prepare(
        `SELECT * FROM messages WHERE smtp_message_id = ? OR smtp_message_id = ? LIMIT 1`
      )
        .bind(ref, `<${normalizedRef}>`)
        .first();
      if (parentMsg) break;
    }

    // Fallback: match latest outbound email sent to sender's email address
    if (!parentMsg && body.from_email) {
      const sender = String(body.from_email).toLowerCase().trim();
      parentMsg = await c.env.DB.prepare(
        `SELECT m.* FROM messages m
         JOIN contacts ct ON ct.id = m.contact_id
         WHERE LOWER(ct.email) = ? AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.status IN ('SENT', 'OPENED', 'REPLIED')
         ORDER BY m.sent_at DESC LIMIT 1`
      )
        .bind(sender)
        .first();
    }

    if (!parentMsg) {
      return c.json(
        { ok: true, matched: false, reason: 'No matching outbound message found' },
        200
      );
    }

    const now = body.received_at || new Date().toISOString();
    const replyId = crypto.randomUUID();
    const isBounce = isBounceNotification(body);

    try {
      await c.env.DB.prepare(
        `INSERT INTO messages (
          id, company_id, contact_id, cycle_number, channel, direction, step, status,
          subject, body, smtp_message_id, replied_at, created_at, sender_account_id, is_bounce
        ) VALUES (?, ?, ?, ?, 'EMAIL', 'INBOUND', 'REPLY', 'REPLIED', ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          replyId,
          parentMsg.company_id,
          parentMsg.contact_id,
          parentMsg.cycle_number,
          body.subject || `Re: ${parentMsg.subject || ''}`,
          body.body || '',
          inboundMessageId,
          now,
          now,
          parentMsg.sender_account_id || null,
          isBounce ? 1 : 0
        )
        .run();
    } catch (err) {
      if (/unique/i.test(String(err?.message || ''))) {
        const duplicate = await c.env.DB.prepare(
          `SELECT id FROM messages
           WHERE direction = 'INBOUND' AND smtp_message_id = ?
           LIMIT 1`
        )
          .bind(inboundMessageId)
          .first();
        return c.json({
          ok: true,
          matched: true,
          duplicate: true,
          duplicate_ignored: true,
          reply_message_id: duplicate?.id || null,
          parent_message_id: null,
        });
      }
      throw err;
    }

    if (isBounce) {
      // Bounce: do not count as a reply. Revert the outbound to SENT only if no
      // genuine inbound reply exists for this lead, then park the company.
      await c.env.DB.prepare(
        `UPDATE messages SET status = 'SENT', replied_at = NULL
         WHERE id = ? AND status IN ('SENT', 'OPENED', 'REPLIED')
           AND NOT EXISTS (
             SELECT 1 FROM messages r
             WHERE r.company_id = ? AND r.direction = 'INBOUND' AND COALESCE(r.is_bounce, 0) = 0
           )`
      )
        .bind(parentMsg.id, parentMsg.company_id)
        .run();
      await c.env.DB.prepare(
        `UPDATE companies SET parked_at = COALESCE(parked_at, ?), park_reason = 'BOUNCED' WHERE id = ?`
      )
        .bind(now, parentMsg.company_id)
        .run();
    } else {
      await c.env.DB.prepare(
        `UPDATE messages SET status = 'REPLIED', replied_at = ? WHERE id = ?`
      )
        .bind(now, parentMsg.id)
        .run();
    }

    // A reply/bounce stops the rest of the sequence, including ungenerated
    // DRAFT follow-up slots that would otherwise be picked up later.
    await c.env.DB.prepare(
      `UPDATE messages SET cancelled_at = ?
       WHERE contact_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND step IN ('FU_3D', 'FU_7D', 'FU_14D', 'FU_21D')
         AND status IN ('DRAFT', 'QUEUED') AND cancelled_at IS NULL`
    )
      .bind(now, parentMsg.contact_id)
      .run();

    if (!isBounce) {
      await c.env.DB.prepare(
        `INSERT INTO message_events (id, message_id, event_type, raw_payload, created_at)
         VALUES (?, ?, 'REPLIED', ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          parentMsg.id,
          JSON.stringify({ from: body.from_email, in_reply_to: body.in_reply_to, reply_id: replyId }),
          now
        )
        .run();

      // Fire-and-forget Slack notification. A Slack failure must never fail the
      // reply ingest, so it is enqueued (durable, retried by the queue consumer).
      const notification = queueSlackReplyNotification(c.env, { replyId }).catch((err) => {
        console.error('[Slack] enqueue error:', err.message);
      });
      try {
        c.executionCtx.waitUntil(notification);
      } catch {
        await notification;
      }
    }

    return c.json({
      ok: true,
      matched: true,
      bounced: isBounce,
      parent_message_id: parentMsg.id,
      reply_message_id: replyId,
    });
  });

  return app;
}

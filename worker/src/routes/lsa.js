import { Hono } from 'hono';
import { getAppSettings, hydrateCompany, hydrateContact, setAppSettings } from '../db/client.js';
import {
  buildEmailTemplateExemplar,
  splitTemplateOutput,
} from '../utils/gemini.js';
import { stripQuotedReply } from '../utils/replyParser.js';
import { prepareLsaBatch } from '../services/lsaBatch.js';
import { listSenderAccountsWithCounts } from '../services/senderAccounts.js';

const TABS = new Set(['All', 'In queue', 'Contacted', 'Replied', 'Parked', 'Excluded']);

function classifyLead(messages, company) {
  const outbound = messages.filter((m) => m.direction === 'OUTBOUND' && !m.cancelled_at);
  const inbound = messages.filter((m) => m.direction === 'INBOUND' && !m.is_bounce);
  const email = outbound.filter((m) => m.channel === 'EMAIL');
  const replied = inbound.length > 0;
  const contacted = email.some((m) => ['SENT', 'OPENED', 'REPLIED'].includes(m.status));
  const inQueue = email.some((m) => ['QUEUED', 'SENDING'].includes(m.status));
  const excluded = outbound.length > 0 && outbound.every((m) => m.status === 'SKIPPED_MISSING_DATA');
  const hasDraft = email.some((m) => m.status === 'DRAFT');
  let status = 'New';
  if (replied) status = 'Replied';
  else if (contacted) status = 'Contacted';
  else if (inQueue) status = 'In queue';
  else if (excluded) status = 'Excluded';
  else if (hasDraft || company.last_prepared_on) status = 'Parked';
  if (company.parked_at || company.park_reason) status = 'Parked';

  const sent = email.filter((m) => m.sent_at).sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
  const queuedFollowUp = email
    .filter((m) => m.status === 'QUEUED' && m.step !== 'INITIAL')
    .sort((a, b) => String(a.scheduled_send_at).localeCompare(String(b.scheduled_send_at)))[0];
  const latestReply = inbound.sort((a, b) => String(b.replied_at || b.created_at).localeCompare(String(a.replied_at || a.created_at)))[0];

  return {
    status,
    date_sent: sent[0]?.sent_at || null,
    follow_up: queuedFollowUp?.scheduled_send_at || null,
    replied_at: latestReply?.replied_at || latestReply?.created_at || null,
    reply_preview: latestReply ? stripQuotedReply(latestReply.body).slice(0, 220) : null,
    park_reason: company.park_reason || null,
  };
}

export function createLsaRouter() {
  const app = new Hono();

  app.get('/leads', async (c) => {
    const tab = TABS.has(c.req.query('tab')) ? c.req.query('tab') : 'All';
    const q = String(c.req.query('q') || '').trim().toLowerCase();
    const country = String(c.req.query('country') || '').trim().toUpperCase();
    const qualification = String(c.req.query('qualification') || '').trim();
    const variant = String(c.req.query('variant') || '').trim().toUpperCase();

    const { results: companyRows } = await c.env.DB.prepare(
      `SELECT * FROM companies WHERE is_flat_lead = 1 ORDER BY import_order ASC, created_at ASC`
    ).all();
    const { results: contactRows } = await c.env.DB.prepare(
      'SELECT * FROM contacts WHERE company_id IN (SELECT id FROM companies WHERE is_flat_lead = 1)'
    ).all();
    const { results: messageRows } = await c.env.DB.prepare(
      `SELECT m.* FROM messages m
       JOIN companies co ON co.id = m.company_id
       WHERE co.is_flat_lead = 1`
    ).all();

    const messagesByContact = new Map();
    for (const msg of messageRows || []) {
      const list = messagesByContact.get(msg.contact_id) || [];
      list.push(msg);
      messagesByContact.set(msg.contact_id, list);
    }
    const contactsByCompany = new Map();
    for (const row of contactRows || []) {
      const list = contactsByCompany.get(row.company_id) || [];
      list.push(hydrateContact(row));
      contactsByCompany.set(row.company_id, list);
    }
    const { results: assignmentRows } = await c.env.DB.prepare(
      `SELECT ea.lead_id, ea.experiment_id, ea.variant_id, ev.name AS variant_name, ev.label AS variant_label
       FROM experiment_assignments ea
       JOIN experiments e ON e.id = ea.experiment_id
       JOIN experiment_variants ev ON ev.id = ea.variant_id
       WHERE e.lead_type = 'LSA'
       ORDER BY e.created_at DESC`
    ).all();
    const assignmentByCompany = new Map();
    for (const row of assignmentRows || []) {
      if (!assignmentByCompany.has(row.lead_id)) assignmentByCompany.set(row.lead_id, row);
    }

    let leads = (companyRows || []).map((row) => {
      const company = hydrateCompany(row);
      const contact = (contactsByCompany.get(row.id) || [])[0] || null;
      const state = classifyLead(messagesByContact.get(contact?.id) || [], company);
      const assignment = assignmentByCompany.get(row.id);
      return {
        company_id: company.id,
        company_name: company.company_name,
        contact_id: contact?.id || null,
        name: contact?.full_name || company.company_name,
        job_title: contact?.role_title || '',
        email: contact?.email || '',
        phone: company.company_phone || '',
        industry: company.sector || '',
        city: company.city || '',
        state: company.state || '',
        country: company.country || '',
        timezone: company.timezone || '',
        qualification_status: contact?.qualification_status || 'Pending',
        last_prepared_on: company.last_prepared_on || null,
        park_reason: company.park_reason || null,
        experiment_id: assignment?.experiment_id || null,
        variant_id: assignment?.variant_id || null,
        variant_name: assignment?.variant_name || null,
        variant_label: assignment?.variant_label || null,
        ...state,
      };
    });

    const metrics = {
      total: leads.length,
      contacted: leads.filter((l) => ['Contacted', 'Replied'].includes(l.status)).length,
      in_queue: leads.filter((l) => l.status === 'In queue').length,
      replied: leads.filter((l) => l.status === 'Replied').length,
      parked: leads.filter((l) => l.status === 'Parked').length,
      excluded: leads.filter((l) => l.status === 'Excluded').length,
      new: leads.filter((l) => l.status === 'New').length,
      qualified: leads.filter((l) => l.qualification_status === 'Qualified').length,
    };

    if (tab !== 'All') leads = leads.filter((l) => l.status === tab);
    if (country) leads = leads.filter((l) => l.country === country);
    if (qualification) leads = leads.filter((l) => l.qualification_status === qualification);
    if (variant) leads = leads.filter((l) => l.variant_name === variant);
    if (q) {
      leads = leads.filter((l) =>
        [l.name, l.company_name, l.email, l.job_title, l.city, l.state]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }

    const settings = await getAppSettings(c.env.DB, c.env);
    const countries = [...new Set((companyRows || []).map((r) => r.country).filter(Boolean))].sort();
    const accounts = await listSenderAccountsWithCounts(c.env.DB);
    const horizon = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const { results: heldRows } = await c.env.DB.prepare(
      `SELECT COALESCE(m.sender_account_id, 'gmail') AS account_id, COUNT(*) AS cnt
       FROM messages m
       JOIN companies co ON co.id = m.company_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.status = 'DRAFT' AND m.step <> 'INITIAL'
         AND m.scheduled_send_at IS NOT NULL AND m.scheduled_send_at <= ?
       GROUP BY COALESCE(m.sender_account_id, 'gmail')`
    )
      .bind(horizon)
      .all();
    const heldByAccount = new Map((heldRows || []).map((row) => [row.account_id, Number(row.cnt || 0)]));

    const accounted = accounts.map((account) => ({
      id: account.id,
      label: account.label,
      provider: account.provider,
      from_email: account.from_email,
      from_name: account.from_name,
      daily_cap: account.daily_cap,
      sent_24h: account.sent_24h,
      sent_today: account.sent_today || 0,
      sent_total: account.sent_total || 0,
      active: account.active,
      last_verified_at: account.last_verified_at || null,
      last_error: account.last_error || null,
      held: heldByAccount.get(account.id) || 0,
    }));

    const initialTotal = await c.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM companies WHERE is_flat_lead = 1'
    ).first();
    const initialSent = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT m.company_id) AS cnt FROM messages m
       JOIN companies co ON co.id = m.company_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.step = 'INITIAL' AND m.status IN ('SENT', 'OPENED', 'REPLIED')`
    ).first();
    const followTotals = await c.env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN m.status IN ('SENT', 'OPENED', 'REPLIED') THEN 1 ELSE 0 END) AS sent
       FROM messages m JOIN companies co ON co.id = m.company_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.step IN ('FU_3D', 'FU_7D', 'FU_14D', 'FU_21D')`
    ).first();
    const totalLeads = Number(initialTotal?.cnt || 0);
    const initialSentCount = Number(initialSent?.cnt || 0);
    const initialRemaining = Math.max(0, totalLeads - initialSentCount);
    const followTotal = Number(followTotals?.total || 0);
    const followSent = Number(followTotals?.sent || 0);
    const followRemaining = Math.max(0, followTotal - followSent);
    const phase =
      initialRemaining > 0 ? 'initial' : followRemaining > 0 ? 'followups' : 'complete';

    return c.json({
      leads,
      metrics,
      countries,
      accounts: accounted,
      campaign: {
        phase,
        initial_total: totalLeads,
        initial_sent: initialSentCount,
        initial_remaining: initialRemaining,
        followup_total: followTotal,
        followup_sent: followSent,
        followup_remaining: followRemaining,
        completed_at: settings.lsa_campaign_completed_at || null,
      },
      dry_run: String(settings.dry_run).toLowerCase() === 'true',
      live_approved: String(settings.lsa_live_batch_approved).toLowerCase() === 'true',
      paused: String(settings.lsa_paused).toLowerCase() === 'true',
      start_date: settings.lsa_start_date || null,
    });
  });

  app.get('/next-run', async (c) => {
    const settings = await getAppSettings(c.env.DB, c.env);
    const paused = String(settings.lsa_paused).toLowerCase() === 'true';
    const approved = String(settings.lsa_live_batch_approved).toLowerCase() === 'true';
    const dryRun = String(settings.dry_run).toLowerCase() === 'true' || !approved;
    const accounts = await listSenderAccountsWithCounts(c.env.DB);
    const activeCap = accounts
      .filter((account) => account.active)
      .reduce((sum, account) => sum + account.daily_cap, 0);
    const cap = dryRun ? 3 : Math.min(30, activeCap || 30);
    const today = new Date().toISOString().slice(0, 10);
    const startDate = String(settings.lsa_start_date || '').slice(0, 10);
    const beforeStart = Boolean(startDate && today < startDate);
    const now = new Date();
    const runAt = new Date(now);
    runAt.setUTCHours(4, 0, 0, 0);
    if (runAt <= now) runAt.setUTCDate(runAt.getUTCDate() + 1);
    const horizon = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

    const { results: queuedRows } = await c.env.DB.prepare(
      `SELECT m.id, m.step, m.subject, m.body, m.scheduled_send_at, co.company_name, ct.full_name
       FROM messages m
       JOIN companies co ON co.id = m.company_id
       JOIN contacts ct ON ct.id = m.contact_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.status IN ('QUEUED', 'SENDING')
         AND m.scheduled_send_at IS NOT NULL AND m.scheduled_send_at <= ?
       ORDER BY m.scheduled_send_at ASC
       LIMIT 50`
    )
      .bind(horizon)
      .all();

    const { results: scheduledRows } = await c.env.DB.prepare(
      `SELECT m.id, m.step, m.scheduled_send_at, co.company_name, ct.full_name
       FROM messages m
       JOIN companies co ON co.id = m.company_id
       JOIN contacts ct ON ct.id = m.contact_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.status = 'DRAFT' AND m.step <> 'INITIAL'
         AND m.scheduled_send_at IS NOT NULL AND m.scheduled_send_at <= ?
       ORDER BY m.scheduled_send_at ASC
       LIMIT 50`
    )
      .bind(horizon)
      .all();

    const preparedRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM companies WHERE is_flat_lead = 1 AND last_prepared_on = ?`
    )
      .bind(now.toISOString().slice(0, 10))
      .first();
    const consumed = Math.max(Number(preparedRow?.cnt || 0), (queuedRows || []).length);
    const remaining = beforeStart ? 0 : Math.max(0, cap - consumed);

    const { results: leadRows } = await c.env.DB.prepare(
      `SELECT * FROM companies co
       WHERE co.is_flat_lead = 1 AND (co.last_prepared_on IS NULL OR co.last_prepared_on <> ?)
         AND NOT EXISTS (
           SELECT 1 FROM messages m
           WHERE m.company_id = co.id AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         )
       ORDER BY co.import_order ASC, co.created_at ASC
       LIMIT ?`
    )
      .bind(now.toISOString().slice(0, 10), Math.max(1, remaining) * 4)
      .all();

    const senderName = settings.email_sender_name || settings.smtp_from_name || 'Co-Ventech Team';
    const template = settings.ai_email_template || '';
    const leads = [];
    const companiesSeen = new Set();
    for (const row of leadRows || []) {
      if (leads.length >= remaining) break;
      const company = hydrateCompany(row);
      const key = String(company.company_name || '').toLowerCase();
      if (!key || companiesSeen.has(key)) continue;
      companiesSeen.add(key);
      const contactRow = await c.env.DB.prepare(
        'SELECT * FROM contacts WHERE company_id = ? ORDER BY persona_slot ASC LIMIT 1'
      )
        .bind(company.id)
        .first();
      const contact = hydrateContact(contactRow);
      const rendered = buildEmailTemplateExemplar({
        company,
        contact,
        senderName,
        step: 'INITIAL',
        template,
      });
      const preview = splitTemplateOutput(rendered, `${company.company_name} — LSA follow-up`);
      leads.push({
        company_id: company.id,
        company_name: company.company_name,
        contact_id: contact?.id || null,
        name: contact?.full_name || company.company_name,
        email: contact?.email || '',
        timezone: company.timezone || '',
        preview_subject: preview.subject,
        preview_body: preview.body,
      });
    }

    return c.json({
      run_at_utc: runAt.toISOString(),
      run_at_local: runAt.toLocaleString(),
      paused,
      dry_run: dryRun,
      live_approved: approved,
      start_date: startDate || null,
      before_start: beforeStart,
      accounts: accounts.map((account) => ({
        id: account.id,
        label: account.label,
        from_name: account.from_name,
        daily_cap: account.daily_cap,
        sent_24h: account.sent_24h,
        sent_today: account.sent_today || 0,
        sent_total: account.sent_total || 0,
        active: account.active,
      })),
      batch_size: cap,
      consumed,
      remaining,
      queued: (queuedRows || []).map((row) => ({
        id: row.id,
        company_name: row.company_name,
        name: row.full_name,
        step: row.step,
        subject: row.subject,
        body: row.body,
        scheduled_send_at: row.scheduled_send_at,
      })),
      scheduled_follow_ups: (scheduledRows || []).map((row) => ({
        id: row.id,
        company_name: row.company_name,
        name: row.full_name,
        step: row.step,
        scheduled_send_at: row.scheduled_send_at,
      })),
      leads,
    });
  });

  app.post('/prepare-today', async (c) => {
    const result = await prepareLsaBatch(c.env.DB, c.env, { force: true, manual: true });
    return c.json(result);
  });

  app.post('/approve-live', async (c) => {
    await setAppSettings(c.env.DB, { lsa_live_batch_approved: 'true', dry_run: 'false' });
    return c.json({ ok: true, live_approved: true, dry_run: false });
  });

  app.post('/pause', async (c) => {
    await setAppSettings(c.env.DB, { lsa_paused: 'true' });
    return c.json({ ok: true, paused: true });
  });

  app.post('/resume', async (c) => {
    await setAppSettings(c.env.DB, { lsa_paused: 'false' });
    return c.json({ ok: true, paused: false });
  });

  return app;
}

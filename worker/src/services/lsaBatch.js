import { getAppSettings, hydrateCompany, hydrateContact, setAppSettings } from '../db/client.js';
import { buildAiPromptConfig, generateFullSequenceWithAi } from '../utils/ai.js';
import { sanitizeField } from '../utils/normalizer.js';
import {
  STEP_OFFSET_DAYS,
  addDaysWindow,
  nextSendWindow,
  parseRegionTimezones,
  resolveTimezone,
} from '../utils/schedule.js';
import { queueEmailSequence, saveGeneratedSequence } from '../routes/drafts.js';
import {
  applyExperimentVariant,
  assignEligibleLeads,
  buildExperimentPromptConfig,
  resolveExperimentAssignment,
  variantConfigFromSettings,
} from '../routes/experiments.js';
import { listSenderAccountsWithCounts } from './senderAccounts.js';

const FOLLOW_UP_STEPS = ['FU_3D', 'FU_7D', 'FU_14D', 'FU_21D'];
const STEP_RANK = { FU_3D: 1, FU_7D: 2, FU_14D: 3, FU_21D: 4 };

function sendWindow(company, settings) {
  return {
    timezone: resolveTimezone(company, parseRegionTimezones(settings.send_region_timezones)),
    hour: Number(
      company.send_hour_local !== null && company.send_hour_local !== undefined
        ? company.send_hour_local
        : settings.send_hour_local || 11
    ),
    minute: Number(
      company.send_minute_local !== null && company.send_minute_local !== undefined
        ? company.send_minute_local
        : settings.send_minute_local || 0
    ),
    windowMinutes: Number(settings.send_window_minutes || 10),
  };
}

async function createFollowUpSlots(db, { company, contact, settings, baseIso, senderAccountId }) {
  const { timezone, hour, minute, windowMinutes } = sendWindow(company, settings);
  const now = new Date().toISOString();
  for (const step of FOLLOW_UP_STEPS) {
    const existing = await db
      .prepare(
        `SELECT id FROM messages WHERE contact_id = ? AND channel = 'EMAIL'
           AND direction = 'OUTBOUND' AND step = ? LIMIT 1`
      )
      .bind(contact.id, step)
      .first();
    if (existing) continue;
    const scheduled = timezone
      ? addDaysWindow({
          baseIso,
          days: STEP_OFFSET_DAYS[step] ?? 0,
          timezone,
          hour,
          minute,
          windowMinutes,
        })
      : new Date(new Date(baseIso).getTime() + (STEP_OFFSET_DAYS[step] || 0) * 86400000).toISOString();
    await db
      .prepare(
        `INSERT INTO messages (
          id, company_id, contact_id, cycle_number, channel, direction, step, status,
          subject, body, secondary_body, custom_prompt_used, scheduled_send_at,
          sender_account_id, created_at
        ) VALUES (?, ?, ?, 1, 'EMAIL', 'OUTBOUND', ?, 'DRAFT', NULL, '', NULL, NULL, ?, ?, ?)`
      )
      .bind(crypto.randomUUID(), company.id, contact.id, step, scheduled, senderAccountId, now)
      .run();
  }
}

async function generateFollowUpRow(db, settings, { row, account, scheduledSendAt }) {
  const companyRow = await db
    .prepare('SELECT * FROM companies WHERE id = ?')
    .bind(row.company_id)
    .first();
  const company = hydrateCompany(companyRow);
  const contactRow = await db
    .prepare('SELECT * FROM contacts WHERE id = ?')
    .bind(row.contact_id)
    .first();
  const contact = hydrateContact(contactRow);
  if (!company || !contact) throw new Error('Lead not found for follow-up');

  const result = await generateFullSequenceWithAi({
    settings,
    company,
    contact,
    systemInstructions: settings.ai_system_instructions || '',
    emailTemplate: settings.ai_email_template || '',
    senderName: account.from_name || 'Co-Ventech Team',
    promptConfig: buildAiPromptConfig(settings),
  });
  const stepData = (result.steps || []).find((s) => s.step === row.step);
  const body = stepData?.email?.body;
  if (!body) throw new Error(`No generated body for ${row.step}`);
  await db
    .prepare(
      `UPDATE messages SET subject = ?, body = ?, status = 'QUEUED', scheduled_send_at = ?,
        sender_account_id = ? WHERE id = ? AND status = 'DRAFT'`
    )
    .bind(stepData.email?.subject || row.subject || null, body, scheduledSendAt, account.id, row.id)
    .run();
  return result;
}

async function initialRemainingCount(db) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM companies co
       WHERE co.is_flat_lead = 1 AND NOT EXISTS (
         SELECT 1 FROM messages m
         WHERE m.company_id = co.id AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
           AND m.step = 'INITIAL' AND m.status IN ('SENT', 'OPENED', 'REPLIED')
       )`
    )
    .first();
  return Number(row?.cnt || 0);
}

async function followUpRemainingCount(db) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM messages m
       JOIN companies co ON co.id = m.company_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.step IN ('FU_3D', 'FU_7D', 'FU_14D', 'FU_21D')
         AND m.status NOT IN ('SENT', 'OPENED', 'REPLIED', 'SKIPPED_MISSING_DATA')
         AND m.cancelled_at IS NULL
         AND co.parked_at IS NULL
         AND EXISTS (
           SELECT 1 FROM messages init
           WHERE init.contact_id = m.contact_id AND init.channel = 'EMAIL' AND init.direction = 'OUTBOUND'
             AND init.step = 'INITIAL' AND init.status IN ('SENT', 'OPENED') AND init.cancelled_at IS NULL
         )
         AND NOT EXISTS (
           SELECT 1 FROM messages r
           WHERE r.company_id = m.company_id AND r.direction = 'INBOUND' AND COALESCE(r.is_bounce, 0) = 0
         )`
    )
    .first();
  return Number(row?.cnt || 0);
}

async function nextFollowUpRows(db) {
  const { results } = await db
    .prepare(
      `SELECT m.* FROM messages m
       JOIN companies co ON co.id = m.company_id
       WHERE co.is_flat_lead = 1 AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
         AND m.status = 'DRAFT' AND m.step IN ('FU_3D', 'FU_7D', 'FU_14D', 'FU_21D')
         AND m.cancelled_at IS NULL
         AND co.parked_at IS NULL
         AND EXISTS (
           SELECT 1 FROM messages init
           WHERE init.contact_id = m.contact_id AND init.channel = 'EMAIL' AND init.direction = 'OUTBOUND'
             AND init.step = 'INITIAL' AND init.status IN ('SENT', 'OPENED') AND init.cancelled_at IS NULL
         )
         AND NOT EXISTS (
           SELECT 1 FROM messages r
           WHERE r.company_id = m.company_id AND r.direction = 'INBOUND' AND COALESCE(r.is_bounce, 0) = 0
         )
         AND NOT EXISTS (
           SELECT 1 FROM messages prev
           WHERE prev.contact_id = m.contact_id AND prev.channel = 'EMAIL'
             AND prev.direction = 'OUTBOUND'
             AND prev.step IN ('FU_3D', 'FU_7D', 'FU_14D', 'FU_21D')
             AND (
               (m.step = 'FU_7D' AND prev.step = 'FU_3D') OR
               (m.step = 'FU_14D' AND prev.step IN ('FU_3D', 'FU_7D')) OR
               (m.step = 'FU_21D' AND prev.step IN ('FU_3D', 'FU_7D', 'FU_14D'))
             )
             AND prev.status NOT IN ('SENT', 'OPENED', 'REPLIED', 'SKIPPED_MISSING_DATA')
         )
       ORDER BY CASE m.step WHEN 'FU_3D' THEN 1 WHEN 'FU_7D' THEN 2 WHEN 'FU_14D' THEN 3 ELSE 4 END,
                co.import_order ASC`
    )
    .all();
  return results || [];
}

async function generateNextFollowUps(db, settings, { active, capacity, limit }) {
  const rows = await nextFollowUpRows(db);
  const seenContacts = new Set();
  const followUps = { generated: [], parked: [], held: [] };
  let used = 0;

  for (const row of rows) {
    if (used >= limit) break;
    if (seenContacts.has(row.contact_id)) continue;
    const accountId = row.sender_account_id || active[0]?.id || null;
    const account = accountId ? active.find((item) => item.id === accountId) : null;
    if (!account) {
      followUps.held.push({
        contact_id: row.contact_id,
        account_id: accountId,
        reason: accountId ? 'account_paused' : 'no_active_account',
      });
      continue;
    }
    if ((capacity.get(accountId) || 0) <= 0) {
      followUps.held.push({ contact_id: row.contact_id, account_id: accountId, reason: 'account_cap_reached' });
      continue;
    }
    const companyRow = await db.prepare('SELECT * FROM companies WHERE id = ?').bind(row.company_id).first();
    const company = hydrateCompany(companyRow);
    if (!company) continue;
    const { timezone, hour, minute, windowMinutes } = sendWindow(company, settings);
    const scheduledSendAt = timezone
      ? nextSendWindow({ timezone, hour, minute, windowMinutes })
      : new Date().toISOString();
    try {
      await generateFollowUpRow(db, settings, { row, account, scheduledSendAt });
      capacity.set(accountId, Math.max(0, (capacity.get(accountId) || 0) - 1));
      seenContacts.add(row.contact_id);
      used += 1;
      followUps.generated.push({
        contact_id: row.contact_id,
        company_id: row.company_id,
        company_name: company.company_name,
        account_id: accountId,
        step: row.step,
        scheduled_send_at: scheduledSendAt,
      });
    } catch (err) {
      followUps.parked.push({ contact_id: row.contact_id, step: row.step, reason: err.message });
    }
  }
  return followUps;
}

/**
 * Daily campaign. Phase 1 sends initial emails until every flat LSA lead has a
 * sent INITIAL. Phase 2 then sends follow-ups in step order. Completion is
 * recorded when both are exhausted.
 */
export async function prepareLsaBatch(db, env, { force = false, manual = false } = {}) {
  const settings = await getAppSettings(db, env);
  if (String(settings.lsa_paused).toLowerCase() === 'true' && !manual) {
    return { ok: true, skipped: true, reason: 'lsa_paused', prepared: 0 };
  }
  const today = new Date().toISOString().slice(0, 10);
  const startDate = String(settings.lsa_start_date || '').slice(0, 10);
  if (!manual && startDate && today < startDate) {
    return { ok: true, skipped: true, reason: 'before_start_date', start_date: startDate, prepared: 0 };
  }

  const approved = String(settings.lsa_live_batch_approved).toLowerCase() === 'true';
  const dryRun = String(settings.dry_run).toLowerCase() === 'true' || !approved;
  const configured = Math.max(1, Number(settings.lsa_batch_size || 30));
  const nowIso = new Date().toISOString();

  const accounts = await listSenderAccountsWithCounts(db);
  const active = accounts.filter((account) => account.active);
  const activeCap = active.reduce((sum, account) => sum + account.daily_cap, 0);
  const cap = dryRun ? Math.min(3, activeCap || 3) : Math.min(configured, activeCap || configured);
  const capacity = new Map(active.map((account) => [account.id, account.daily_cap - account.sent_24h]));

  const initialRemaining = await initialRemainingCount(db);
  const phase = initialRemaining > 0 ? 'initial' : 'followups';

  if (phase === 'followups') {
    const followRemaining = await followUpRemainingCount(db);
    if (followRemaining === 0) {
      const completedAt = settings.lsa_campaign_completed_at || nowIso;
      if (!settings.lsa_campaign_completed_at) {
        await setAppSettings(db, { lsa_campaign_completed_at: completedAt });
      }
      return {
        ok: true,
        phase: 'complete',
        completed: true,
        completed_at: completedAt,
        prepared_count: 0,
        follow_ups: { generated: [], parked: [], held: [] },
        capacity: Object.fromEntries(capacity),
      };
    }
    const remaining = Math.max(0, cap);
    const followUps = await generateNextFollowUps(db, settings, {
      active,
      capacity,
      limit: remaining,
    });
    const left = await followUpRemainingCount(db);
    let completedAt = null;
    if (left === 0) {
      completedAt = nowIso;
      await setAppSettings(db, { lsa_campaign_completed_at: completedAt });
    }
    return {
      ok: true,
      phase: 'followups',
      approved,
      dry_run: dryRun,
      cap,
      prepared_count: 0,
      follow_ups: followUps,
      remaining_follow_ups: left,
      completed_at: completedAt,
      capacity: Object.fromEntries(capacity),
    };
  }

  // Phase 1: initial emails only. Follow-up slots are created but not sent.
  const experiment = await db
    .prepare(
      `SELECT * FROM experiments
       WHERE lead_type = 'LSA' AND status IN ('active', 'paused')
       ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 1`
    )
    .first();
  if (experiment?.status === 'paused') {
    return {
      ok: true,
      skipped: true,
      reason: 'experiment_paused',
      phase,
      prepared: 0,
      approved,
      dry_run: dryRun,
      initial_remaining: initialRemaining,
      capacity: Object.fromEntries(capacity),
    };
  }

  let leadRows = [];
  let remainingTotal = 0;
  if (experiment) {
    // Daily A/B/C batch: up to 10 eligible leads per variant, leftovers roll over to later runs.
    await assignEligibleLeads(db, experiment.id, experiment.lead_type || 'LSA');
    const { results: variants } = await db
      .prepare('SELECT id, name FROM experiment_variants WHERE experiment_id = ? ORDER BY name ASC')
      .bind(experiment.id)
      .all();
    const { results: preparedToday } = await db
      .prepare(
        `SELECT ea.variant_id, COUNT(*) AS cnt
         FROM companies c
         JOIN experiment_assignments ea ON ea.lead_id = c.id AND ea.experiment_id = ?
         WHERE c.last_prepared_on = ?
         GROUP BY ea.variant_id`
      )
      .bind(experiment.id, today)
      .all();
    const preparedByVariant = new Map(
      (preparedToday || []).map((r) => [r.variant_id, Number(r.cnt || 0)])
    );
    const dailyPerVariant = variantConfigFromSettings(settings).dailyPerVariant;
    const buckets = [];
    for (const v of variants || []) {
      const remaining = Math.max(0, dailyPerVariant - (preparedByVariant.get(v.id) || 0));
      remainingTotal += remaining;
      if (remaining === 0) continue;
      const { results } = await db
        .prepare(
          `SELECT c.* FROM companies c
           JOIN experiment_assignments ea ON ea.lead_id = c.id AND ea.experiment_id = ?
           WHERE ea.variant_id = ?
             AND c.is_flat_lead = 1
             AND (c.last_prepared_on IS NULL OR c.last_prepared_on <> ?)
             AND NOT EXISTS (
               SELECT 1 FROM messages m
               WHERE m.company_id = c.id AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
                 AND m.cancelled_at IS NULL
             )
           ORDER BY c.import_order ASC, c.created_at ASC
           LIMIT ?`
        )
        .bind(experiment.id, v.id, today, remaining)
        .all();
      buckets.push(results || []);
    }
    if (remainingTotal === 0 && !force) {
      return {
        ok: true,
        skipped: true,
        reason: 'today_batch_already_prepared',
        phase,
        prepared: 0,
        approved,
        dry_run: dryRun,
        initial_remaining: initialRemaining,
        capacity: Object.fromEntries(capacity),
      };
    }
    // Interleave A/B/C so limited sender capacity is spread across variants.
    const maxBucket = Math.max(0, ...buckets.map((b) => b.length));
    for (let i = 0; i < maxBucket; i += 1) {
      for (const bucket of buckets) {
        if (bucket[i]) leadRows.push(bucket[i]);
      }
    }
  } else {
    const preparedRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM companies WHERE is_flat_lead = 1 AND last_prepared_on = ?`
      )
      .bind(today)
      .first();
    const alreadyPrepared = Number(preparedRow?.cnt || 0);
    const capacityTotal = [...capacity.values()].reduce((sum, value) => sum + Math.max(0, value), 0);
    remainingTotal = Math.max(0, Math.min(cap - alreadyPrepared, capacityTotal));
    if (remainingTotal === 0 && !force) {
      return {
        ok: true,
        skipped: true,
        reason: 'today_batch_already_prepared',
        phase,
        prepared: 0,
        approved,
        dry_run: dryRun,
        initial_remaining: initialRemaining,
        capacity: Object.fromEntries(capacity),
      };
    }
    const { results } = await db
      .prepare(
        `SELECT * FROM companies
         WHERE is_flat_lead = 1 AND (last_prepared_on IS NULL OR last_prepared_on <> ?)
           AND NOT EXISTS (
             SELECT 1 FROM messages m
             WHERE m.company_id = companies.id AND m.channel = 'EMAIL' AND m.direction = 'OUTBOUND'
           )
         ORDER BY import_order ASC, created_at ASC
         LIMIT ?`
      )
      .bind(today, Math.max(45, remainingTotal * 3))
      .all();
    leadRows = results || [];
  }

  const prepared = [];
  const parked = [];
  const companiesSeen = new Set();
  const promptConfig = buildAiPromptConfig(settings);

  for (const row of leadRows || []) {
    if (prepared.length >= remainingTotal) break;
    const company = hydrateCompany(row);
    if (!company.company_name) continue;
    if (companiesSeen.has(company.company_name.toLowerCase())) continue;
    companiesSeen.add(company.company_name.toLowerCase());

    const account = active
      .filter((item) => (capacity.get(item.id) || 0) > 0)
      .sort((a, b) => (capacity.get(b.id) || 0) - (capacity.get(a.id) || 0) || a.id.localeCompare(b.id))[0];
    if (!account) break;

    const contactRow = await db
      .prepare('SELECT * FROM contacts WHERE company_id = ? ORDER BY persona_slot ASC LIMIT 1')
      .bind(company.id)
      .first();
    const contact = hydrateContact(contactRow);
    if (!contact?.has_email || !sanitizeField(contact.email)) {
      parked.push({ company_id: company.id, reason: 'missing_email' });
      await db.prepare('UPDATE companies SET last_prepared_on = ? WHERE id = ?').bind(today, company.id).run();
      continue;
    }

    try {
      const experimentAssignment = await resolveExperimentAssignment(db, company.id);
      const generated = await generateFullSequenceWithAi({
        settings,
        company,
        contact,
        systemInstructions: settings.ai_system_instructions || '',
        emailTemplate: experimentAssignment?.body_template || settings.ai_email_template || '',
        senderName: account.from_name || 'Co-Ventech Team',
        promptConfig: buildExperimentPromptConfig(settings, experimentAssignment),
      });
      applyExperimentVariant(generated, experimentAssignment);
      await saveGeneratedSequence(db, {
        company,
        contact,
        generated,
        channels: ['EMAIL'],
        steps: ['INITIAL'],
        senderAccountId: account.id,
        experimentAssignment,
      });
      const queued = await queueEmailSequence(db, env, contact.id);
      if (queued?.error) {
        parked.push({ company_id: company.id, reason: queued.error });
      } else {
        const initialRow = await db
          .prepare(
            `SELECT * FROM messages WHERE contact_id = ? AND channel = 'EMAIL'
               AND direction = 'OUTBOUND' AND step = 'INITIAL'
             ORDER BY created_at DESC LIMIT 1`
          )
          .bind(contact.id)
          .first();
        await createFollowUpSlots(db, {
          company,
          contact,
          settings,
          baseIso: initialRow?.scheduled_send_at || nowIso,
          senderAccountId: account.id,
        });
        capacity.set(account.id, Math.max(0, (capacity.get(account.id) || 0) - 1));
        prepared.push({
          company_id: company.id,
          contact_id: contact.id,
          company_name: company.company_name,
          account_id: account.id,
          account_from: account.from_name,
          source: generated.source,
          warning: generated.warning || generated.fallback_reason || null,
          queued: queued.messages?.length || 0,
        });
      }
      await db
        .prepare('UPDATE companies SET last_prepared_on = ?, timezone = COALESCE(timezone, ?) WHERE id = ?')
        .bind(today, company.timezone || null, company.id)
        .run();
    } catch (err) {
      parked.push({ company_id: company.id, reason: err.message });
      await db.prepare('UPDATE companies SET last_prepared_on = ? WHERE id = ?').bind(today, company.id).run();
    }
  }

  return {
    ok: true,
    phase: 'initial',
    date: today,
    approved,
    dry_run: dryRun,
    cap,
    prepared_count: prepared.length,
    parked_count: parked.length,
    initial_remaining: initialRemaining,
    follow_ups: { generated: [], parked: [], held: [] },
    prepared,
    parked,
    capacity: Object.fromEntries(capacity),
  };
}

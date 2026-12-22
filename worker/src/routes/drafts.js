import { Hono } from 'hono';
import { getAppSettings, hydrateCompany, hydrateContact, hydrateMessage } from '../db/client.js';
import { buildAiPromptConfig, generateFullSequenceWithAi } from '../utils/ai.js';
import { sanitizeField } from '../utils/normalizer.js';
import {
  STEP_OFFSET_DAYS,
  addDaysWindow,
  nextSendWindow,
  parseRegionTimezones,
  resolveTimezone,
} from '../utils/schedule.js';
import {
  applyExperimentVariant,
  buildExperimentPromptConfig,
  resolveExperimentAssignment,
} from './experiments.js';

const STEPS = ['INITIAL', 'FU_3D', 'FU_7D', 'FU_14D', 'FU_21D'];
const CHANNELS = ['EMAIL', 'LINKEDIN', 'SMS'];

/**
 * Persist a generated sequence (or a single channel) for one contact.
 * Existing DRAFT / SKIPPED_MISSING_DATA rows for the selected channels are replaced;
 * sent/opened/replied messages are never touched.
 */
export async function saveGeneratedSequence(
  db,
  {
    company,
    contact,
    generated,
    customPrompt = null,
    channels = CHANNELS,
    steps = STEPS,
    senderAccountId = null,
    experimentAssignment = null,
  } = {}
) {
  const selectedChannels = [...new Set((channels || CHANNELS).filter((ch) => CHANNELS.includes(ch)))];
  const selectedSteps = [...new Set((steps || STEPS).filter((step) => STEPS.includes(step)))];
  if (!company?.id || !contact?.id || !selectedChannels.length || !selectedSteps.length) return [];

  const channelPlaceholders = selectedChannels.map(() => '?').join(', ');
  await db
    .prepare(
      `DELETE FROM messages
       WHERE contact_id = ? AND direction = 'OUTBOUND'
       AND status IN ('DRAFT', 'SKIPPED_MISSING_DATA')
       AND channel IN (${channelPlaceholders})`
    )
    .bind(contact.id, ...selectedChannels)
    .run();

  const stepMap = new Map();
  for (const s of generated?.steps || []) {
    stepMap.set(s.step, s);
  }

  const now = new Date().toISOString();
  const createdMessages = [];
  const emailAllowed = Boolean(contact.has_email && sanitizeField(contact.email));
  const linkedinAllowed = Boolean(contact.has_linkedin && sanitizeField(contact.linkedin_url));
  const smsAllowed = Boolean(contact.has_personal_phone && sanitizeField(contact.personal_phone));

  for (const stepName of selectedSteps) {
    const stepData = stepMap.get(stepName) || {};

    if (selectedChannels.includes('EMAIL')) {
      const emailStatus = emailAllowed ? 'DRAFT' : 'SKIPPED_MISSING_DATA';
      const emailMsgId = crypto.randomUUID();
      const emailSubject =
        emailStatus === 'DRAFT'
          ? stepData.email?.subject || `${company.company_name} — ${stepName}`
          : null;
      const emailBody =
        emailStatus === 'DRAFT'
          ? stepData.email?.body || ''
          : 'SKIPPED: Missing contact email address.';

      const isExperimentInitial = Boolean(experimentAssignment && stepName === 'INITIAL' && emailStatus === 'DRAFT');
      await db
        .prepare(
          `INSERT INTO messages (
            id, company_id, contact_id, cycle_number, channel, direction, step, status,
            subject, body, secondary_body, custom_prompt_used, sender_account_id,
            experiment_id, variant_id, template_version, created_at
          ) VALUES (?, ?, ?, ?, 'EMAIL', 'OUTBOUND', ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          emailMsgId,
          company.id,
          contact.id,
          1,
          stepName,
          emailStatus,
          emailSubject,
          emailBody,
          customPrompt,
          senderAccountId,
          isExperimentInitial ? experimentAssignment.experiment_id : null,
          isExperimentInitial ? experimentAssignment.variant_id : null,
          isExperimentInitial ? experimentAssignment.template_version : null,
          now
        )
        .run();

      if (isExperimentInitial) {
        await db
          .prepare(
            `UPDATE experiment_assignments
             SET generation_status = 'GENERATED',
                 initial_message_id = ?
             WHERE experiment_id = ? AND lead_id = ?`
          )
          .bind(emailMsgId, experimentAssignment.experiment_id, company.id)
          .run();
      }
      createdMessages.push(emailMsgId);
    }

    if (selectedChannels.includes('LINKEDIN')) {
      const liStatus = linkedinAllowed ? 'DRAFT' : 'SKIPPED_MISSING_DATA';
      const liMsgId = crypto.randomUUID();
      const liNote =
        liStatus === 'DRAFT'
          ? stepData.linkedin?.connection_note || ''
          : 'SKIPPED: Missing contact LinkedIn profile URL.';
      const liDm = liStatus === 'DRAFT' ? stepData.linkedin?.post_accept_dm || '' : null;

      await db
        .prepare(
          `INSERT INTO messages (
            id, company_id, contact_id, cycle_number, channel, direction, step, status,
            subject, body, secondary_body, custom_prompt_used, sender_account_id, created_at
          ) VALUES (?, ?, ?, ?, 'LINKEDIN', 'OUTBOUND', ?, ?, NULL, ?, ?, ?, ?, ?)`
        )
        .bind(
          liMsgId,
          company.id,
          contact.id,
          1,
          stepName,
          liStatus,
          liNote,
          liDm,
          customPrompt,
          senderAccountId,
          now
        )
        .run();
      createdMessages.push(liMsgId);
    }

    if (selectedChannels.includes('SMS')) {
      // STRICT PERSONAL PHONE GUARD — company_phone NEVER triggers SMS.
      const smsStatus = smsAllowed ? 'DRAFT' : 'SKIPPED_MISSING_DATA';
      const smsMsgId = crypto.randomUUID();
      const smsBody = smsAllowed
        ? stepData.sms?.body || ''
        : 'SKIPPED: No personal/direct mobile number on this contact. Company switchboard numbers are excluded from SMS.';

      await db
        .prepare(
          `INSERT INTO messages (
            id, company_id, contact_id, cycle_number, channel, direction, step, status,
            subject, body, secondary_body, custom_prompt_used, sender_account_id, created_at
          ) VALUES (?, ?, ?, ?, 'SMS', 'OUTBOUND', ?, ?, NULL, ?, NULL, ?, ?, ?)`
        )
        .bind(
          smsMsgId,
          company.id,
          contact.id,
          1,
          stepName,
          smsStatus,
          smsBody,
          customPrompt,
          senderAccountId,
          now
        )
        .run();
      createdMessages.push(smsMsgId);
    }
  }

  if (!createdMessages.length) return [];
  const { results: savedRows } = await db
    .prepare(`SELECT * FROM messages WHERE id IN (${createdMessages.map(() => '?').join(',')})`)
    .bind(...createdMessages)
    .all();
  return (savedRows || []).map(hydrateMessage);
}

/** Advance a candidate instant to a day whose global send window has capacity. */
async function nextAvailableWindow(
  db,
  candidateIso,
  { cap, timezone, hour, minute, frequency, weekday, dayOfMonth, windowMinutes }
) {
  let candidate = candidateIso;
  for (let guard = 0; guard < 60; guard++) {
    const day = candidate.slice(0, 10);
    const row = await db
      .prepare(
        `SELECT COUNT(*) as cnt FROM messages
         WHERE channel = 'EMAIL' AND direction = 'OUTBOUND'
           AND status IN ('QUEUED', 'SENDING', 'SENT', 'OPENED', 'REPLIED')
           AND (substr(scheduled_send_at, 1, 10) = ? OR substr(sent_at, 1, 10) = ?)`
      )
      .bind(day, day)
      .first();
    if (Number(row?.cnt || 0) < cap) return candidate;
    // Capacity overflow rolls to the next configured send window, not the next day.
    candidate = nextSendWindow({
      timezone,
      hour,
      minute,
      frequency,
      weekday,
      dayOfMonth,
      windowMinutes,
      now: new Date(candidate),
    });
  }
  return candidate;
}

/**
 * Queue a contact's DRAFT email sequence. INITIAL lands in the next configured
 * local send window (daily, weekly, or monthly); follow-ups are anchored at
 * +7/+14/+21 calendar days from the INITIAL.
 */
export async function queueEmailSequence(db, env, contactId) {  const contact = await db.prepare('SELECT * FROM contacts WHERE id = ?').bind(contactId).first();
  if (!contact) return { error: 'Contact not found', status: 404 };

  const company = await db
    .prepare('SELECT * FROM companies WHERE id = ?')
    .bind(contact.company_id)
    .first();
  if (!company) return { error: 'Company not found', status: 404 };

  const settings = await getAppSettings(db, env);
  const timezone = resolveTimezone(company, parseRegionTimezones(settings.send_region_timezones));
  if (!timezone) {
    return {
      error:
        'No resolvable region/timezone for this lead. Set its location or region before scheduling.',
      status: 409,
    };
  }

  const hour = Number(
    company.send_hour_local !== null && company.send_hour_local !== undefined
      ? company.send_hour_local
      : settings.send_hour_local || 11
  );
  const minute = Number(
    company.send_minute_local !== null && company.send_minute_local !== undefined
      ? company.send_minute_local
      : settings.send_minute_local || 0
  );
  const frequency = settings.send_frequency || 'daily';
  const weekday = Number(settings.send_weekday ?? 1);
  const dayOfMonth = Number(settings.send_day_of_month || 1);
  const windowMinutes = Number(settings.send_window_minutes || 10);
  const cap = Math.max(1, Number(settings.daily_send_cap || 50));

  const { results: draftRows } = await db
    .prepare(
      `SELECT * FROM messages
       WHERE contact_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND status = 'DRAFT' AND cancelled_at IS NULL
         AND (experiment_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM experiments e WHERE e.id = messages.experiment_id AND e.status = 'paused'
         ))
         AND (step = 'INITIAL' OR length(trim(body)) > 0)
       ORDER BY created_at ASC`
    )
    .bind(contactId)
    .all();

  const initial = await db
    .prepare(
      `SELECT * FROM messages
       WHERE contact_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
         AND step = 'INITIAL'
         AND status IN ('QUEUED', 'SENDING', 'SENT', 'OPENED', 'REPLIED')
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(contactId)
    .first();

  const hasDraftInitial = (draftRows || []).some((row) => row.step === 'INITIAL');
  let baseIso;
  if (hasDraftInitial || !initial) {
    baseIso = nextSendWindow({
      timezone,
      hour,
      minute,
      frequency,
      weekday,
      dayOfMonth,
      windowMinutes,
    });
  } else if (['SENT', 'OPENED', 'REPLIED'].includes(initial.status) && initial.sent_at) {
    baseIso = initial.sent_at;
  } else {
    baseIso = initial.scheduled_send_at || nextSendWindow({
      timezone,
      hour,
      minute,
      frequency,
      weekday,
      dayOfMonth,
      windowMinutes,
    });
  }

  const queuedIds = [];
  for (const row of draftRows || []) {
    const offset = STEP_OFFSET_DAYS[row.step] ?? 0;
    let candidate = addDaysWindow({ baseIso, days: offset, timezone, hour, minute, windowMinutes });
    // A manually-approved overdue step still waits for the next local window.
    if (new Date(candidate).getTime() <= Date.now()) {
      candidate = nextSendWindow({
        timezone,
        hour,
        minute,
        frequency,
        weekday,
        dayOfMonth,
        windowMinutes,
      });
    }
    candidate = await nextAvailableWindow(db, candidate, {
      cap,
      timezone,
      hour,
      minute,
      frequency,
      weekday,
      dayOfMonth,
      windowMinutes,
    });
    const result = await db
      .prepare(`UPDATE messages SET status = 'QUEUED', scheduled_send_at = ? WHERE id = ? AND status = 'DRAFT'`)
      .bind(candidate, row.id)
      .run();
    if (Number(result?.meta?.changes || 0) > 0) queuedIds.push(row.id);
  }

  if (!queuedIds.length) {
    return { error: 'No DRAFT emails available to queue', status: 409 };
  }

  const { results: queuedRows } = await db
    .prepare(`SELECT * FROM messages WHERE id IN (${queuedIds.map(() => '?').join(',')})`)
    .bind(...queuedIds)
    .all();

  for (const row of queuedRows || []) {
    if (row.experiment_id && row.step === 'INITIAL') {
      await db
        .prepare(
          `UPDATE experiment_assignments
           SET initial_send_status = 'QUEUED', initial_message_id = ?
           WHERE experiment_id = ? AND lead_id = ?`
        )
        .bind(row.id, row.experiment_id, row.company_id)
        .run();
    }
  }

  return { messages: (queuedRows || []).map(hydrateMessage) };
}

export function createDraftsRouter() {
  const app = new Hono();

  /**
   * Generate full 4-step x 3-channel outreach sequence for a contact slot in a single Gemini call.
   * Enforces:
   * - Zero Auto-Send (status = DRAFT)
   * - Personal Phone Guard for SMS (SKIPPED_MISSING_DATA unless contact.has_personal_phone)
   * - Missing email/LinkedIn channel guards (SKIPPED_MISSING_DATA)
   */
  app.post('/contacts/:contactId/generate-sequence', async (c) => {
    const contactId = c.req.param('contactId');
    const body = await c.req.json().catch(() => ({}));
    const customPrompt = body.custom_prompt ? String(body.custom_prompt).trim() : null;

    const contactRow = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?')
      .bind(contactId)
      .first();
    if (!contactRow) return c.json({ error: 'Contact not found' }, 404);

    const companyRow = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?')
      .bind(contactRow.company_id)
      .first();
    if (!companyRow) return c.json({ error: 'Company not found' }, 404);

    const contact = hydrateContact(contactRow);
    const company = hydrateCompany(companyRow);

    const settings = await getAppSettings(c.env.DB, c.env);
    const experimentAssignment = await resolveExperimentAssignment(c.env.DB, company.id);

    const generated = await generateFullSequenceWithAi({
      settings,
      company,
      contact,
      customPrompt,
      systemInstructions: settings.ai_system_instructions || '',
      emailTemplate: experimentAssignment?.body_template || settings.ai_email_template || '',
      senderName: settings.email_sender_name || settings.smtp_from_name || 'Co-Ventech Team',
      promptConfig: buildExperimentPromptConfig(settings, experimentAssignment),
    });
    applyExperimentVariant(generated, experimentAssignment);

    const messages = await saveGeneratedSequence(c.env.DB, {
      company,
      contact,
      generated,
      customPrompt,
      experimentAssignment,
    });

    return c.json({
      source: generated.source,
      messages,
    });
  });

  /**
   * Generate/backfill only one channel's 4-step drafts. Used after a missing
   * email, LinkedIn, or personal mobile value is supplied post-import.
   */
  app.post('/contacts/:contactId/generate-channel', async (c) => {
    const contactId = c.req.param('contactId');
    const body = await c.req.json().catch(() => ({}));
    const requested = String(body.channel || '').toUpperCase();
    const channel = CHANNELS.includes(requested) ? requested : null;
    if (!channel) {
      return c.json({ error: 'channel must be EMAIL, LINKEDIN, or SMS' }, 400);
    }

    const contactRow = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?')
      .bind(contactId)
      .first();
    if (!contactRow) return c.json({ error: 'Contact not found' }, 404);

    const companyRow = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?')
      .bind(contactRow.company_id)
      .first();
    if (!companyRow) return c.json({ error: 'Company not found' }, 404);

    const contact = hydrateContact(contactRow);
    const company = hydrateCompany(companyRow);

    if (channel === 'EMAIL' && !(contact.has_email && sanitizeField(contact.email))) {
      return c.json({ error: 'Cannot generate EMAIL drafts without a contact email address' }, 400);
    }
    if (channel === 'LINKEDIN' && !(contact.has_linkedin && sanitizeField(contact.linkedin_url))) {
      return c.json({ error: 'Cannot generate LINKEDIN drafts without a LinkedIn profile URL' }, 400);
    }
    if (channel === 'SMS' && !(contact.has_personal_phone && sanitizeField(contact.personal_phone))) {
      return c.json(
        { error: 'Cannot generate SMS drafts without a personal/direct mobile number on the contact' },
        400
      );
    }

    const settings = await getAppSettings(c.env.DB, c.env);
    const customPrompt = body.custom_prompt ? String(body.custom_prompt).trim() : null;
    const experimentAssignment =
      channel === 'EMAIL' ? await resolveExperimentAssignment(c.env.DB, company.id) : null;
    const generated = await generateFullSequenceWithAi({
      settings,
      company,
      contact,
      customPrompt,
      systemInstructions: settings.ai_system_instructions || '',
      emailTemplate: experimentAssignment?.body_template || settings.ai_email_template || '',
      senderName: settings.email_sender_name || settings.smtp_from_name || 'Co-Ventech Team',
      promptConfig: buildExperimentPromptConfig(settings, experimentAssignment),
    });
    applyExperimentVariant(generated, experimentAssignment);

    const messages = await saveGeneratedSequence(c.env.DB, {
      company,
      contact,
      generated,
      customPrompt,
      channels: [channel],
      experimentAssignment,
    });

    return c.json({
      source: generated.source,
      channel,
      messages,
    });
  });

  /**
   * Regenerate all eligible channels for one step and one contact.
   */
  app.post('/contacts/:contactId/regenerate-step', async (c) => {
    const contactId = c.req.param('contactId');
    const body = await c.req.json().catch(() => ({}));
    const step = String(body.step || '').toUpperCase();
    if (!STEPS.includes(step)) {
      return c.json({ error: 'step must be INITIAL, FU_7D, FU_14D, or FU_21D' }, 400);
    }
    const customPrompt = body.custom_prompt ? String(body.custom_prompt).trim() : null;

    const contactRow = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?')
      .bind(contactId)
      .first();
    if (!contactRow) return c.json({ error: 'Contact not found' }, 404);

    const companyRow = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?')
      .bind(contactRow.company_id)
      .first();
    if (!companyRow) return c.json({ error: 'Company not found' }, 404);

    const contact = hydrateContact(contactRow);
    const company = hydrateCompany(companyRow);
    const settings = await getAppSettings(c.env.DB, c.env);
    const experimentAssignment =
      step === 'INITIAL' ? await resolveExperimentAssignment(c.env.DB, company.id) : null;
    const generated = await generateFullSequenceWithAi({
      settings,
      company,
      contact,
      customPrompt,
      systemInstructions: settings.ai_system_instructions || '',
      emailTemplate: experimentAssignment?.body_template || settings.ai_email_template || '',
      senderName: settings.email_sender_name || settings.smtp_from_name || 'Co-Ventech Team',
      promptConfig: buildExperimentPromptConfig(settings, experimentAssignment),
    });
    applyExperimentVariant(generated, experimentAssignment);

    const stepData = (generated.steps || []).find((entry) => entry.step === step) || {};
    const { results: existingRows } = await c.env.DB.prepare(
      `SELECT * FROM messages
       WHERE contact_id = ? AND step = ? AND direction = 'OUTBOUND'
       ORDER BY created_at ASC`
    )
      .bind(contact.id, step)
      .all();

    const byChannel = new Map((existingRows || []).map((row) => [row.channel, row]));
    const updatedIds = [];
    const emailAllowed = Boolean(contact.has_email && sanitizeField(contact.email));
    const linkedinAllowed = Boolean(contact.has_linkedin && sanitizeField(contact.linkedin_url));
    const smsAllowed = Boolean(
      contact.has_personal_phone && sanitizeField(contact.personal_phone)
    );

    for (const channel of CHANNELS) {
      const existingRow = byChannel.get(channel);
      if (existingRow && !['DRAFT', 'SKIPPED_MISSING_DATA'].includes(existingRow.status)) {
        updatedIds.push(existingRow.id);
        continue;
      }
      const rowId = existingRow?.id || crypto.randomUUID();

      let status = 'SKIPPED_MISSING_DATA';
      let subject = null;
      let bodyText = '';
      let secondaryBody = null;

      if (channel === 'EMAIL') {
        status = emailAllowed ? 'DRAFT' : 'SKIPPED_MISSING_DATA';
        subject = emailAllowed
          ? stepData.email?.subject || existingRow?.subject || `${company.company_name} — ${step}`
          : null;
        bodyText = emailAllowed
          ? stepData.email?.body || ''
          : 'SKIPPED: Missing contact email address.';
      } else if (channel === 'LINKEDIN') {
        status = linkedinAllowed ? 'DRAFT' : 'SKIPPED_MISSING_DATA';
        bodyText = linkedinAllowed
          ? stepData.linkedin?.connection_note || ''
          : 'SKIPPED: Missing contact LinkedIn profile URL.';
        secondaryBody = linkedinAllowed ? stepData.linkedin?.post_accept_dm || '' : null;
      } else if (channel === 'SMS') {
        status = smsAllowed ? 'DRAFT' : 'SKIPPED_MISSING_DATA';
        bodyText = smsAllowed
          ? stepData.sms?.body || ''
          : 'SKIPPED: No personal/direct mobile number on this contact. Company switchboard numbers are excluded from SMS.';
      }

      const isExperimentInitial = Boolean(
        experimentAssignment && step === 'INITIAL' && channel === 'EMAIL' && status === 'DRAFT'
      );
      const expId = isExperimentInitial ? experimentAssignment.experiment_id : null;
      const varId = isExperimentInitial ? experimentAssignment.variant_id : null;
      const tplVersion = isExperimentInitial ? experimentAssignment.template_version : null;

      if (existingRow) {
        await c.env.DB.prepare(
          `UPDATE messages
           SET status = ?, subject = ?, body = ?, secondary_body = ?, custom_prompt_used = ?,
               experiment_id = ?, variant_id = ?, template_version = ?
           WHERE id = ?`
        )
          .bind(status, subject, bodyText, secondaryBody, customPrompt, expId, varId, tplVersion, rowId)
          .run();
      } else {
        await c.env.DB.prepare(
          `INSERT INTO messages (
            id, company_id, contact_id, cycle_number, channel, direction, step, status,
            subject, body, secondary_body, custom_prompt_used,
            experiment_id, variant_id, template_version, created_at
          ) VALUES (?, ?, ?, 1, ?, 'OUTBOUND', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            rowId,
            contact.company_id,
            contact.id,
            channel,
            step,
            status,
            subject,
            bodyText,
            secondaryBody,
            customPrompt,
            expId,
            varId,
            tplVersion,
            new Date().toISOString()
          )
          .run();
      }
      if (isExperimentInitial) {
        await c.env.DB.prepare(
          `UPDATE experiment_assignments
           SET generation_status = 'GENERATED', initial_message_id = ?
           WHERE experiment_id = ? AND lead_id = ?`
        )
          .bind(rowId, expId, contact.company_id)
          .run();
      }
      updatedIds.push(rowId);
    }

    if (updatedIds.length === 0) {
      return c.json({ source: generated.source, step, messages: [] });
    }

    const { results: updatedRows } = await c.env.DB.prepare(
      `SELECT * FROM messages WHERE id IN (${updatedIds.map(() => '?').join(',')})`
    )
      .bind(...updatedIds)
      .all();

    return c.json({
      source: generated.source,
      step,
      messages: (updatedRows || []).map(hydrateMessage),
    });
  });

  /**
   * Inline edit or regenerate a single draft message.
   */
  app.patch('/messages/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ error: 'Message not found' }, 404);

    const body = await c.req.json().catch(() => ({}));

    if (body.regenerate) {
      const contactRow = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?')
        .bind(existing.contact_id)
        .first();
      const companyRow = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?')
        .bind(existing.company_id)
        .first();
      const contact = hydrateContact(contactRow);
      const company = hydrateCompany(companyRow);
      const settings = await getAppSettings(c.env.DB, c.env);

      // Re-check channel guardrails
      if (existing.channel === 'SMS' && !(contact.has_personal_phone && sanitizeField(contact.personal_phone))) {
        return c.json({ error: 'Cannot generate SMS draft without personal_phone on contact' }, 400);
      }

      const experimentAssignment =
        existing.channel === 'EMAIL' && existing.step === 'INITIAL'
          ? await resolveExperimentAssignment(c.env.DB, company.id)
          : null;
      const generated = await generateFullSequenceWithAi({
        settings,
        company,
        contact,
        customPrompt: body.custom_prompt_used || null,
        systemInstructions: settings.ai_system_instructions || '',
        emailTemplate: experimentAssignment?.body_template || settings.ai_email_template || '',
        senderName: settings.email_sender_name || settings.smtp_from_name || 'Co-Ventech Team',
        promptConfig: buildExperimentPromptConfig(settings, experimentAssignment),
      });
      applyExperimentVariant(generated, experimentAssignment);

      const match = (generated.steps || []).find((s) => s.step === existing.step) || generated.steps?.[0];
      let nextSubject = existing.subject;
      let nextBody = existing.body;
      let nextSecondary = existing.secondary_body;

      if (match) {
        if (existing.channel === 'EMAIL') {
          nextSubject = match.email?.subject || existing.subject;
          nextBody = match.email?.body || existing.body;
        } else if (existing.channel === 'LINKEDIN') {
          nextBody = match.linkedin?.connection_note || existing.body;
          nextSecondary = match.linkedin?.post_accept_dm || existing.secondary_body;
        } else if (existing.channel === 'SMS') {
          nextBody = match.sms?.body || existing.body;
        }
      }

      await c.env.DB.prepare(
        `UPDATE messages SET subject = ?, body = ?, secondary_body = ?, custom_prompt_used = ? WHERE id = ?`
      )
        .bind(nextSubject, nextBody, nextSecondary, body.custom_prompt_used || null, id)
        .run();
    } else {
      await c.env.DB.prepare(
        `UPDATE messages SET subject = ?, body = ?, secondary_body = ?, custom_prompt_used = ? WHERE id = ?`
      )
        .bind(
          body.subject !== undefined ? body.subject : existing.subject,
          body.body !== undefined ? body.body : existing.body,
          body.secondary_body !== undefined ? body.secondary_body : existing.secondary_body,
          body.custom_prompt_used !== undefined ? body.custom_prompt_used : existing.custom_prompt_used,
          id
        )
        .run();
    }

    const updated = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    return c.json({ message: hydrateMessage(updated) });
  });

  /**
   * Human approval for EMAIL: queue with warm-up daily cap & staggered jitter.
   */
  app.post('/messages/:id/approve-email', async (c) => {
    const id = c.req.param('id');
    const msg = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    if (!msg) return c.json({ error: 'Message not found' }, 404);
    if (msg.channel !== 'EMAIL') {
      return c.json({ error: 'Only EMAIL drafts can be queued for SMTP' }, 400);
    }
    if (msg.status !== 'DRAFT') {
      return c.json(
        { error: `Cannot approve email with status ${msg.status}; only DRAFT emails can be queued` },
        409
      );
    }

    const result = await queueEmailSequence(c.env.DB, c.env, msg.contact_id);
    if (result.error) return c.json({ error: result.error }, result.status);
    return c.json({ message: result.messages[0] || null, messages: result.messages });
  });

  /**
   * Batch-queue selected EMAIL drafts (Send All) for one company.
   */
  app.post('/companies/:companyId/send-all', async (c) => {
    const companyId = c.req.param('companyId');
    const body = await c.req.json().catch(() => ({}));
    const messageIds = [
      ...new Set((Array.isArray(body.message_ids) ? body.message_ids : []).map(String)),
    ];
    if (!messageIds.length) {
      return c.json({ error: 'message_ids must contain at least one message id' }, 400);
    }

    const queued = [];
    const skipped = [];
    const contactIds = new Set();
    for (const id of messageIds) {
      const msg = await c.env.DB.prepare(
        'SELECT company_id, contact_id, channel FROM messages WHERE id = ?'
      )
        .bind(id)
        .first();
      if (!msg || msg.company_id !== companyId) {
        skipped.push({ id, reason: 'Message not found for this company' });
        continue;
      }
      if (msg.channel !== 'EMAIL') {
        skipped.push({ id, reason: 'Only EMAIL drafts can be queued for SMTP' });
        continue;
      }
      contactIds.add(msg.contact_id);
    }

    for (const contactId of contactIds) {
      const result = await queueEmailSequence(c.env.DB, c.env, contactId);
      if (result.error) skipped.push({ id: contactId, reason: result.error });
      else queued.push(...result.messages);
    }

    return c.json({ queued, skipped });
  });

  /**
   * Create a fresh DRAFT from an already-sent/failed email so a corrected contact
   * address or copy can be regenerated and queued again. The old attempt stays in History.
   */
  app.post('/messages/:id/resend-email', async (c) => {
    const id = c.req.param('id');
    const msg = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    if (!msg) return c.json({ error: 'Message not found' }, 404);
    if (msg.channel !== 'EMAIL') {
      return c.json({ error: 'Only EMAIL messages can be resent' }, 400);
    }
    if (!['SENT', 'OPENED', 'REPLIED', 'FAILED'].includes(msg.status)) {
      return c.json(
        { error: `Cannot resend email with status ${msg.status}; only sent or failed emails qualify` },
        409
      );
    }

    const newId = crypto.randomUUID();
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO messages (
        id, company_id, contact_id, cycle_number, channel, direction, step, status,
        subject, body, secondary_body, custom_prompt_used, sender_account_id, created_at
      ) VALUES (?, ?, ?, ?, 'EMAIL', 'OUTBOUND', ?, 'DRAFT', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        newId,
        msg.company_id,
        msg.contact_id,
        Number(msg.cycle_number || 1),
        msg.step,
        msg.subject,
        msg.body,
        msg.secondary_body,
        msg.custom_prompt_used,
        msg.sender_account_id || null,
        now
      )
      .run();

    // A resent INITIAL starts a fresh sequence; stop the old pending follow-ups.
    if (msg.step === 'INITIAL') {
      await c.env.DB.prepare(
        `UPDATE messages SET cancelled_at = ?
         WHERE contact_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
           AND status = 'QUEUED' AND cancelled_at IS NULL`
      )
        .bind(now, msg.contact_id)
        .run();
    }

    const created = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?')
      .bind(newId)
      .first();
    return c.json({ message: hydrateMessage(created) });
  });

  /**
   * Explicit human confirmation for LinkedIn / SMS / manual dispatch.
   */
  app.post('/messages/:id/mark-sent', async (c) => {
    const id = c.req.param('id');
    const msg = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    if (!msg) return c.json({ error: 'Message not found' }, 404);
    if (!['LINKEDIN', 'SMS'].includes(msg.channel)) {
      return c.json(
        { error: 'Only LINKEDIN and SMS drafts can be marked sent manually; EMAIL must use SMTP dispatch' },
        400
      );
    }
    if (msg.status !== 'DRAFT') {
      return c.json(
        { error: `Cannot mark message with status ${msg.status} as sent; only DRAFT messages are allowed` },
        409
      );
    }

    const now = new Date().toISOString();
    await c.env.DB.prepare(`UPDATE messages SET status = 'SENT', sent_at = ? WHERE id = ?`)
      .bind(now, id)
      .run();

    const updated = await c.env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(id).first();
    return c.json({ message: hydrateMessage(updated) });
  });

  /**
   * Generate any missing EMAIL drafts for contacts in a stage, then queue all
   * DRAFT EMAILs into each lead's next local send window.
   */
  app.post('/stages/:stage/send-all', async (c) => {
    const stage = c.req.param('stage');
    const settings = await getAppSettings(c.env.DB, c.env);
    const promptOptions = {
      settings,
      systemInstructions: settings.ai_system_instructions || '',
      emailTemplate: settings.ai_email_template || '',
      senderName: settings.email_sender_name || settings.smtp_from_name || 'Co-Ventech Team',
      promptConfig: buildAiPromptConfig(settings),
    };

    const { results: companyRows } = await c.env.DB.prepare(
      'SELECT * FROM companies WHERE pipeline_stage = ? AND COALESCE(is_flat_lead, 0) = 0'
    )
      .bind(stage)
      .all();

    const generated = [];
    const queued = [];
    const skipped = [];
    const companyIds = new Set();

    for (const companyRow of companyRows || []) {
      const company = hydrateCompany(companyRow);
      const { results: contactRows } = await c.env.DB.prepare(
        'SELECT * FROM contacts WHERE company_id = ? ORDER BY persona_slot ASC'
      )
        .bind(companyRow.id)
        .all();

      for (const contactRow of contactRows || []) {
        const contact = hydrateContact(contactRow);
        if (!contact.has_email || !sanitizeField(contact.email)) {
          skipped.push({
            contact_id: contact.id,
            company_id: companyRow.id,
            reason: 'No email address on this contact',
          });
          continue;
        }

        const { results: emailRows } = await c.env.DB.prepare(
          `SELECT status FROM messages
           WHERE contact_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
             AND cancelled_at IS NULL`
        )
          .bind(contact.id)
          .all();

        const statuses = (emailRows || []).map((row) => row.status);
        const hasDraft = statuses.includes('DRAFT');
        const hasActiveSequence = statuses.some((status) =>
          ['QUEUED', 'SENDING', 'SENT', 'OPENED', 'REPLIED'].includes(status)
        );

        if (!hasDraft) {
          if (hasActiveSequence) {
            skipped.push({
              contact_id: contact.id,
              company_id: companyRow.id,
              reason: 'Sequence already in progress and has no email draft to queue',
            });
            continue;
          }
          const generatedSequence = await generateFullSequenceWithAi({
            ...promptOptions,
            company,
            contact,
          });
          const created = await saveGeneratedSequence(c.env.DB, {
            company,
            contact,
            generated: generatedSequence,
            channels: ['EMAIL'],
          });
          if (created.length) generated.push(contact.id);
        }

        const result = await queueEmailSequence(c.env.DB, c.env, contact.id);
        if (result.error) {
          skipped.push({ contact_id: contact.id, company_id: companyRow.id, reason: result.error });
        } else {
          queued.push(...result.messages);
          companyIds.add(companyRow.id);
        }
      }
    }

    return c.json({
      ok: true,
      stage,
      generated_count: generated.length,
      queued_count: queued.length,
      company_count: companyIds.size,
      skipped_count: skipped.length,
      skipped: skipped.slice(0, 50),
    });
  });

  return app;
}

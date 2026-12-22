import { Hono } from 'hono';
import {
  getAppSettings,
  hydrateCompany,
  hydrateContact,
  hydrateMessage,
  parseJsonSafe,
} from '../db/client.js';
import { buildAiPromptConfig, generateFullSequenceWithAi } from '../utils/ai.js';
import { stripQuotedReply } from '../utils/replyParser.js';
import { saveGeneratedSequence } from './drafts.js';
import {
  applyExperimentVariant,
  buildExperimentPromptConfig,
  resolveExperimentAssignment,
} from './experiments.js';
import {
  classifyRegion,
  computeChannelFlags,
  inferPersonaLabel,
  normalizeDomain,
  PIPELINE_STAGES,
  sanitizeField,
} from '../utils/normalizer.js';

function buildPriorHistorySummary(rows = []) {
  if (!rows.length) return '';
  return rows
    .map((m) => {
      const contact = m.contact_name
        ? `${m.contact_name} (Slot ${m.persona_slot || '?'})`
        : 'Unknown contact';
      const meta = [
        m.direction,
        m.channel,
        m.step,
        m.status,
        `opens=${Number(m.open_count || 0)}`,
      ];
      if (m.replied_at) meta.push(`replied_at=${m.replied_at}`);
      const subject = m.subject ? ` | Subject: ${String(m.subject).slice(0, 120)}` : '';
      const body = m.body
        ? ` | Body: ${String(m.body).replace(/\s+/g, ' ').trim().slice(0, 240)}`
        : '';
      return `- ${contact}: ${meta.join(' | ')}${subject}${body}`;
    })
    .join('\n');
}

export function createCompaniesRouter() {
  const app = new Hono();

  /**
   * List companies with filter support + nested contacts & message summary counts.
   */
  app.get('/', async (c) => {
    const stage = c.req.query('stage');
    const region = c.req.query('region');
    const sector = c.req.query('sector');
    const tier = c.req.query('tier');
    const q = c.req.query('q');

    const conditions = ['COALESCE(is_flat_lead, 0) = 0'];
    const params = [];

    if (stage && stage !== 'ALL') {
      if (stage === 'PIP') {
        conditions.push("pipeline_stage IN ('PIP', 'PIP_MISSING', 'PIP_GENERAL')");
      } else {
        conditions.push('pipeline_stage = ?');
        params.push(stage);
      }
    }
    if (region && region !== 'ALL') {
      conditions.push('region_bucket = ?');
      params.push(region);
    }
    if (sector && sector !== 'ALL') {
      conditions.push('sector = ?');
      params.push(sector);
    }
    if (tier && tier !== 'ALL') {
      conditions.push('tier = ?');
      params.push(tier);
    }
    if (q && q.trim()) {
      const like = `%${q.trim()}%`;
      conditions.push(
        '(company_name LIKE ? OR website LIKE ? OR sector LIKE ? OR signal_or_why LIKE ? OR angle LIKE ? OR arabic_name LIKE ?)'
      );
      params.push(like, like, like, like, like, like);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const { results: companyRows } = await c.env.DB.prepare(
      `SELECT * FROM companies ${whereClause} ORDER BY updated_at DESC, created_at DESC`
    )
      .bind(...params)
      .all();

    const { results: contactRows } = await c.env.DB.prepare(
      'SELECT * FROM contacts ORDER BY persona_slot ASC'
    ).all();

    const { results: msgRows } = await c.env.DB.prepare(
      'SELECT id, company_id, contact_id, cycle_number, channel, direction, step, status, open_count FROM messages'
    ).all();

    const contactsByCompany = new Map();
    for (const row of contactRows || []) {
      const list = contactsByCompany.get(row.company_id) || [];
      list.push(hydrateContact(row));
      contactsByCompany.set(row.company_id, list);
    }

    const statsByCompany = new Map();
    for (const m of msgRows || []) {
      const stat = statsByCompany.get(m.company_id) || {
        draft_count: 0,
        queued_count: 0,
        sent_count: 0,
        opened_count: 0,
        replied_count: 0,
        skipped_count: 0,
        total_opens: 0,
      };
      if (m.status === 'DRAFT') stat.draft_count++;
      if (m.status === 'QUEUED' || m.status === 'SENDING') stat.queued_count++;
      if (m.status === 'SENT') stat.sent_count++;
      if (m.status === 'OPENED') stat.opened_count++;
      if (m.status === 'REPLIED' || m.direction === 'INBOUND') stat.replied_count++;
      if (m.status === 'SKIPPED_MISSING_DATA') stat.skipped_count++;
      stat.total_opens += Number(m.open_count || 0);
      statsByCompany.set(m.company_id, stat);
    }

    const companies = (companyRows || []).map((row) => ({
      ...hydrateCompany(row),
      contacts: contactsByCompany.get(row.id) || [],
      message_stats: statsByCompany.get(row.id) || {
        draft_count: 0,
        queued_count: 0,
        sent_count: 0,
        opened_count: 0,
        replied_count: 0,
        skipped_count: 0,
        total_opens: 0,
      },
    }));

    const { results: stageRows } = await c.env.DB.prepare(
      'SELECT pipeline_stage, COUNT(*) AS count FROM companies WHERE COALESCE(is_flat_lead, 0) = 0 GROUP BY pipeline_stage'
    ).all();
    const stageCounts = Object.fromEntries(
      (stageRows || []).map((row) => [row.pipeline_stage, Number(row.count || 0)])
    );

    return c.json({ companies, stage_counts: stageCounts });
  });

  /**
   * Get full company detail including contacts, messages, and tracking events.
   */
  app.get('/:id', async (c) => {
    const id = c.req.param('id');
    const companyRow = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(id).first();
    if (!companyRow) return c.json({ error: 'Company not found' }, 404);

    const { results: contactRows } = await c.env.DB.prepare(
      'SELECT * FROM contacts WHERE company_id = ? ORDER BY persona_slot ASC'
    )
      .bind(id)
      .all();

    const { results: messageRows } = await c.env.DB.prepare(
      `SELECT m.*, ev.name AS variant_name, ev.label AS variant_label
       FROM messages m
       LEFT JOIN experiment_variants ev ON ev.id = m.variant_id
       WHERE m.company_id = ? ORDER BY m.created_at ASC`
    )
      .bind(id)
      .all();

    const messageIds = (messageRows || []).map((m) => m.id);
    const eventsByMessage = new Map();
    if (messageIds.length > 0) {
      const { results: eventRows } = await c.env.DB.prepare(
        `SELECT * FROM message_events WHERE message_id IN (${messageIds.map(() => '?').join(',')}) ORDER BY created_at DESC`
      )
        .bind(...messageIds)
        .all();

      for (const ev of eventRows || []) {
        const list = eventsByMessage.get(ev.message_id) || [];
        list.push({ ...ev, raw_payload: parseJsonSafe(ev.raw_payload, null) });
        eventsByMessage.set(ev.message_id, list);
      }
    }

    return c.json({
      company: hydrateCompany(companyRow),
      contacts: (contactRows || []).map(hydrateContact),
      messages: (messageRows || []).map((m) => ({
        ...hydrateMessage(m),
        ...(m.direction === 'INBOUND' ? { clean_body: stripQuotedReply(m.body) } : {}),
        events: eventsByMessage.get(m.id) || [],
      })),
    });
  });

  /**
   * Create a single company manually.
   */
  app.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!body.company_name) {
      return c.json({ error: 'company_name is required' }, 400);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const normalizedWebsite = normalizeDomain(body.website);
    const region =
      body.region_bucket || classifyRegion(body.location_raw, normalizedWebsite, body.company_phone);

    await c.env.DB.prepare(
      `INSERT INTO companies (
        id, company_name, website, sector, sub_sector, location_raw, region_bucket,
        company_phone, tier, signal_or_why, angle, arabic_name, custom_context,
        pipeline_stage, current_cycle, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        body.company_name.trim(),
        normalizedWebsite,
        body.sector || 'Technology',
        body.sub_sector || null,
        body.location_raw || null,
        region,
        sanitizeField(body.company_phone),
        body.tier || null,
        body.signal_or_why || null,
        body.angle || null,
        body.arabic_name || null,
        JSON.stringify(body.custom_context || {}),
        PIPELINE_STAGES.includes(body.pipeline_stage) ? body.pipeline_stage : 'NEW_LEADS',
        1,
        now,
        now
      )
      .run();

    const created = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(id).first();
    return c.json({ company: hydrateCompany(created) }, 201);
  });

  /**
   * Inline update company fields or perform a manual pipeline stage transition.
   */
  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ error: 'Company not found' }, 404);

    const body = await c.req.json().catch(() => ({}));

    if (body.pipeline_stage !== undefined) {
      if (!PIPELINE_STAGES.includes(body.pipeline_stage)) {
        return c.json({ error: `Invalid pipeline_stage: ${body.pipeline_stage}` }, 400);
      }
      if (
        ['PIP', 'PIP_MISSING', 'PIP_GENERAL'].includes(body.pipeline_stage) &&
        !(body.pip_note ?? existing.pip_note)
      ) {
        return c.json({ error: 'pip_note is required when moving a company to PIP' }, 400);
      }
      if (body.pipeline_stage === 'CLOSED' && !(body.closed_outcome ?? existing.closed_outcome)) {
        return c.json(
          { error: 'closed_outcome (MEETING_BOOKED | CLOSED_MANUAL) is required when moving to CLOSED' },
          400
        );
      }
    }

    const nextWebsite =
      body.website !== undefined ? normalizeDomain(body.website) : existing.website;
    const nextContext =
      body.custom_context !== undefined
        ? JSON.stringify(
            typeof body.custom_context === 'string'
              ? parseJsonSafe(body.custom_context, {})
              : body.custom_context
          )
        : existing.custom_context;

    const now = new Date().toISOString();
    const hourOverride =
      body.send_hour_local === undefined
        ? existing.send_hour_local
        : body.send_hour_local === null || body.send_hour_local === ''
          ? null
          : Math.max(0, Math.min(23, Number(body.send_hour_local)));
    const minuteOverride =
      body.send_minute_local === undefined
        ? existing.send_minute_local
        : body.send_minute_local === null || body.send_minute_local === ''
          ? null
          : Math.max(0, Math.min(59, Number(body.send_minute_local)));
    await c.env.DB.prepare(
      `UPDATE companies SET
        company_name = ?,
        website = ?,
        sector = ?,
        sub_sector = ?,
        location_raw = ?,
        region_bucket = ?,
        company_phone = ?,
        tier = ?,
        signal_or_why = ?,
        angle = ?,
        arabic_name = ?,
        custom_context = ?,
        pipeline_stage = ?,
        pip_note = ?,
        closed_outcome = ?,
        city = COALESCE(?, city),
        state = COALESCE(?, state),
        country = COALESCE(?, country),
        timezone = ?,
        send_hour_local = ?,
        send_minute_local = ?,
        updated_at = ?
      WHERE id = ?`
    )
      .bind(
        body.company_name ?? existing.company_name,
        nextWebsite,
        body.sector ?? existing.sector,
        body.sub_sector !== undefined ? body.sub_sector : existing.sub_sector,
        body.location_raw !== undefined ? body.location_raw : existing.location_raw,
        body.region_bucket ?? existing.region_bucket,
        body.company_phone !== undefined ? sanitizeField(body.company_phone) : existing.company_phone,
        body.tier !== undefined ? body.tier : existing.tier,
        body.signal_or_why !== undefined ? body.signal_or_why : existing.signal_or_why,
        body.angle !== undefined ? body.angle : existing.angle,
        body.arabic_name !== undefined ? body.arabic_name : existing.arabic_name,
        nextContext,
        body.pipeline_stage ?? existing.pipeline_stage,
        body.pip_note !== undefined ? body.pip_note : existing.pip_note,
        body.closed_outcome !== undefined ? body.closed_outcome : existing.closed_outcome,
        body.city !== undefined ? body.city : null,
        body.state !== undefined ? body.state : null,
        body.country !== undefined ? body.country : null,
        body.timezone !== undefined ? body.timezone : existing.timezone,
        hourOverride,
        minuteOverride,
        now,
        id
      )
      .run();

    const updated = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(id).first();
    return c.json({ company: hydrateCompany(updated) });
  });

  /**
   * PIP retarget: reset to NEW_LEADS and generate fresh drafts using a summary
   * of all prior sent/replied messages as Gemini context. Sent history is kept.
   */
  app.post('/:id/retarget', async (c) => {
    const id = c.req.param('id');
    const existingRow = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(id).first();
    if (!existingRow) return c.json({ error: 'Company not found' }, 404);

    const existing = hydrateCompany(existingRow);

    const { results: priorRows } = await c.env.DB.prepare(
      `SELECT m.*, ct.full_name AS contact_name, ct.persona_slot
       FROM messages m
       JOIN contacts ct ON ct.id = m.contact_id
       WHERE m.company_id = ?
         AND (
           (m.direction = 'OUTBOUND' AND m.status IN ('SENT', 'OPENED', 'REPLIED', 'FAILED'))
           OR m.direction = 'INBOUND'
         )
       ORDER BY COALESCE(m.sent_at, m.replied_at, m.created_at) ASC`
    )
      .bind(id)
      .all();
    const priorHistorySummary = buildPriorHistorySummary(priorRows || []);

    const { results: contactRows } = await c.env.DB.prepare(
      'SELECT * FROM contacts WHERE company_id = ? ORDER BY persona_slot ASC'
    )
      .bind(id)
      .all();
    const contacts = (contactRows || []).map(hydrateContact);

    const settings = await getAppSettings(c.env.DB, c.env);

    // Generate first so a provider failure does not leave the lead partially retargeted.
    const planned = [];
    for (const contact of contacts) {
      const eligible = Boolean(
        (contact.has_email && sanitizeField(contact.email)) ||
          (contact.has_linkedin && sanitizeField(contact.linkedin_url)) ||
          (contact.has_personal_phone && sanitizeField(contact.personal_phone))
      );
      if (!eligible) continue;

      const experimentAssignment = await resolveExperimentAssignment(c.env.DB, existing.id);
      const generated = await generateFullSequenceWithAi({
        settings,
        company: existing,
        contact,
        systemInstructions: settings.ai_system_instructions || '',
        emailTemplate: experimentAssignment?.body_template || settings.ai_email_template || '',
        promptConfig: buildExperimentPromptConfig(settings, experimentAssignment),
        priorHistorySummary,
      });
      applyExperimentVariant(generated, experimentAssignment);
      planned.push({ contact, generated, experimentAssignment });
    }

    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE companies SET pipeline_stage = 'NEW_LEADS', updated_at = ? WHERE id = ?`
    )
      .bind(now, id)
      .run();

    const generatedResults = [];
    for (const { contact, generated, experimentAssignment } of planned) {
      const messages = await saveGeneratedSequence(c.env.DB, {
        company: existing,
        contact,
        generated,
        experimentAssignment,
      });
      generatedResults.push({
        contact_id: contact.id,
        contact_name: contact.full_name,
        source: generated.source,
        messages_count: messages.length,
      });
    }

    const updated = await c.env.DB.prepare('SELECT * FROM companies WHERE id = ?').bind(id).first();
    return c.json({
      company: hydrateCompany(updated),
      prior_message_count: (priorRows || []).length,
      generated: generatedResults,
    });
  });

  /**
   * Add a new contact slot (Slot 1..N) to a company.
   */
  app.post('/:id/contacts', async (c) => {
    const companyId = c.req.param('id');
    const company = await c.env.DB.prepare('SELECT id FROM companies WHERE id = ?')
      .bind(companyId)
      .first();
    if (!company) return c.json({ error: 'Company not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const { results: existingSlots } = await c.env.DB.prepare(
      'SELECT persona_slot FROM contacts WHERE company_id = ?'
    )
      .bind(companyId)
      .all();

    const usedSlots = new Set((existingSlots || []).map((s) => Number(s.persona_slot)));
    let slot = Number(body.persona_slot || 0);
    if (!slot || usedSlots.has(slot)) {
      slot = 1;
      while (usedSlots.has(slot)) slot++;
    }

    const flags = computeChannelFlags(body);
    const contactId = crypto.randomUUID();
    const label = body.persona_label || inferPersonaLabel(slot, body.role_title);

    await c.env.DB.prepare(
      `INSERT INTO contacts (
        id, company_id, persona_slot, persona_label, full_name, role_title,
        email, linkedin_url, personal_phone, has_email, has_linkedin, has_personal_phone
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        contactId,
        companyId,
        slot,
        label,
        sanitizeField(body.full_name),
        body.role_title || null,
        flags.email,
        flags.linkedin_url,
        flags.personal_phone,
        flags.has_email ? 1 : 0,
        flags.has_linkedin ? 1 : 0,
        flags.has_personal_phone ? 1 : 0
      )
      .run();

    const created = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?')
      .bind(contactId)
      .first();
    return c.json({ contact: hydrateContact(created) }, 201);
  });

  app.delete('/:id', async (c) => {
    const id = c.req.param('id');
    await c.env.DB.prepare('DELETE FROM companies WHERE id = ?').bind(id).run();
    return c.json({ ok: true });
  });

  return app;
}

export function createContactsRouter() {
  const app = new Hono();

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ error: 'Contact not found' }, 404);

    const body = await c.req.json().catch(() => ({}));
    const flags = computeChannelFlags({
      email: body.email !== undefined ? body.email : existing.email,
      linkedin_url: body.linkedin_url !== undefined ? body.linkedin_url : existing.linkedin_url,
      personal_phone: body.personal_phone !== undefined ? body.personal_phone : existing.personal_phone,
    });

    const now = new Date().toISOString();
    const qualification =
      body.qualification_status !== undefined
        ? ['Qualified', 'Not Qualified', 'Pending'].includes(body.qualification_status)
          ? body.qualification_status
          : null
        : null;
    if (body.qualification_status !== undefined && qualification === null) {
      return c.json({ error: 'qualification_status must be Qualified, Not Qualified, or Pending' }, 400);
    }

    await c.env.DB.prepare(
      `UPDATE contacts SET
        persona_label = ?,
        full_name = ?,
        role_title = ?,
        email = ?,
        linkedin_url = ?,
        personal_phone = ?,
        has_email = ?,
        has_linkedin = ?,
        has_personal_phone = ?,
        qualification_status = ?,
        qualification_updated_at = ?
      WHERE id = ?`
    )
      .bind(
        body.persona_label ?? existing.persona_label,
        body.full_name !== undefined ? sanitizeField(body.full_name) : existing.full_name,
        body.role_title !== undefined ? body.role_title : existing.role_title,
        flags.email,
        flags.linkedin_url,
        flags.personal_phone,
        flags.has_email ? 1 : 0,
        flags.has_linkedin ? 1 : 0,
        flags.has_personal_phone ? 1 : 0,
        qualification ?? existing.qualification_status ?? 'Pending',
        qualification !== null ? now : existing.qualification_updated_at || null,
        id
      )
      .run();

    // Fixing a bounced address unparks the lead and releases the bounced INITIAL
    // so the daily batch can contact the corrected address.
    if (flags.email !== existing.email && existing.company_id) {
      const parked = await c.env.DB.prepare(
        'SELECT parked_at, park_reason FROM companies WHERE id = ?'
      )
        .bind(existing.company_id)
        .first();
      if (parked?.parked_at || parked?.park_reason) {
        await c.env.DB.prepare(
          'UPDATE companies SET parked_at = NULL, park_reason = NULL WHERE id = ?'
        )
          .bind(existing.company_id)
          .run();
        if (parked.park_reason === 'BOUNCED') {
          await c.env.DB.prepare(
            `UPDATE messages SET cancelled_at = ?
             WHERE company_id = ? AND channel = 'EMAIL' AND direction = 'OUTBOUND'
               AND step = 'INITIAL' AND status IN ('SENT', 'OPENED', 'REPLIED') AND cancelled_at IS NULL`
          )
            .bind(now, existing.company_id)
            .run();
        }
      }
    }

    const updated = await c.env.DB.prepare('SELECT * FROM contacts WHERE id = ?').bind(id).first();
    return c.json({ contact: hydrateContact(updated) });
  });

  return app;
}

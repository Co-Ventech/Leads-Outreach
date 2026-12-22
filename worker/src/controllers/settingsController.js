import { readSettings, toSafeSettings, writeSettings } from '../models/settingsModel.js';

export async function getSettings(c) {
  const settings = await readSettings(c.env.DB, c.env);
  return c.json(toSafeSettings(settings));
}

export async function updateSettings(c) {
  const body = await c.req.json().catch(() => ({}));
  const allowed = [
    'ai_provider',
    'ai_deepseek_model',
    'ai_gemini_model',
    'ai_system_instructions',
    'ai_email_template',
    'calendly_link',
    'ai_template_initial',
    'ai_template_fu_3d',
    'ai_template_fu_7d',
    'ai_template_fu_14d',
    'ai_template_fu_21d',
    'ab_variant_a_subject',
    'ab_variant_a_body',
    'ab_variant_b_subject',
    'ab_variant_b_body',
    'ab_variant_c_subject',
    'ab_variant_c_body',
    'ab_daily_per_variant',
    'email_sender_name',
    'send_hour_local',
    'send_minute_local',
    'send_frequency',
    'send_weekday',
    'send_day_of_month',
    'send_window_minutes',
    'send_region_timezones',
    'ai_persona_slot1',
    'ai_persona_slot2',
    'ai_persona_slot_other',
    'ai_email_constraints',
    'ai_linkedin_constraints',
    'ai_sms_constraints',
    'ai_injected_context_fields',
    'daily_send_cap',
    'min_delay_sec',
    'max_delay_sec',
    'dry_run',
    'lsa_live_batch_approved',
    'lsa_paused',
    'lsa_start_date',
    'smtp_host',
    'smtp_port',
    'smtp_secure',
    'smtp_user',
    'smtp_pass',
    'smtp_from_name',
    'smtp_from_email',
    'imap_host',
    'imap_port',
    'imap_secure',
    'imap_user',
    'imap_pass',
  ];

  // Accept the pre-rename Gemini keys so an old browser tab keeps working.
  const legacyMap = {
    gemini_model: 'ai_gemini_model',
    gemini_system_instructions: 'ai_system_instructions',
    gemini_email_template: 'ai_email_template',
    gemini_persona_slot1: 'ai_persona_slot1',
    gemini_persona_slot2: 'ai_persona_slot2',
    gemini_persona_slot_other: 'ai_persona_slot_other',
    gemini_email_constraints: 'ai_email_constraints',
    gemini_linkedin_constraints: 'ai_linkedin_constraints',
    gemini_sms_constraints: 'ai_sms_constraints',
    gemini_injected_context_fields: 'ai_injected_context_fields',
  };
  for (const [legacyKey, nextKey] of Object.entries(legacyMap)) {
    if (body[nextKey] === undefined && body[legacyKey] !== undefined) body[nextKey] = body[legacyKey];
  }

  const updates = {};
  const secretKeys = new Set(['smtp_pass', 'imap_pass']);
  for (const key of allowed) {
    if (body[key] !== undefined) {
      if (secretKeys.has(key) && String(body[key]).startsWith('••••')) continue;
      updates[key] = body[key];
    }
  }

  const updated = await writeSettings(c.env.DB, updates, c.env);

  // Keep draft/active/paused LSA A/B/C experiment snapshots in sync with settings.
  if (Object.keys(updates).some((key) => key.startsWith('ab_'))) {
    const { results: experiments } = await c.env.DB.prepare(
      "SELECT id FROM experiments WHERE lead_type = 'LSA' AND status IN ('draft', 'active', 'paused')"
    ).all();
    for (const exp of experiments || []) {
      const { results: variants } = await c.env.DB.prepare(
        'SELECT * FROM experiment_variants WHERE experiment_id = ?'
      )
        .bind(exp.id)
        .all();
      for (const v of variants || []) {
        const name = String(v.name || '').toUpperCase();
        const lower = name.toLowerCase();
        if (!['a', 'b', 'c'].includes(lower)) continue;
        const bodyTemplate = String(
          updated[`ab_variant_${lower}_body`] || (lower === 'a' ? updated.ai_email_template || '' : '')
        ).trim();
        const subjectTemplate =
          lower === 'a' ? '' : String(updated[`ab_variant_${lower}_subject`] || '').trim();
        const nextBody = bodyTemplate || v.body_template;
        const nextSubject = lower === 'a' ? (v.subject_template || '') : subjectTemplate || v.subject_template;
        if (nextBody === v.body_template && nextSubject === v.subject_template) continue;
        const match = /^v(\d+)/i.exec(v.template_version || '');
        const nextVersion = match
          ? (v.template_version || '').replace(/^v\d+/i, `v${Number(match[1]) + 1}`)
          : `v2-${v.template_version || 'custom'}`;
        await c.env.DB.prepare(
          'UPDATE experiment_variants SET subject_template = ?, body_template = ?, template_version = ? WHERE id = ?'
        )
          .bind(nextSubject, nextBody, nextVersion, v.id)
          .run();
      }
    }
  }

  return c.json({ ok: true, settings: toSafeSettings(updated) });
}

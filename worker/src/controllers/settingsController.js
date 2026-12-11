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
  return c.json({ ok: true, settings: toSafeSettings(updated) });
}

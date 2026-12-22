import { Hono } from 'hono';
import {
  buildAiPromptConfig,
  DEFAULT_EMAIL_TEMPLATE,
  DEFAULT_VARIANT_B_BODY,
  DEFAULT_VARIANT_B_SUBJECT,
  DEFAULT_VARIANT_C_BODY,
  DEFAULT_VARIANT_C_SUBJECT,
} from '../utils/gemini.js';

export const VARIANT_B_BODY = DEFAULT_VARIANT_B_BODY;
export const VARIANT_C_BODY = DEFAULT_VARIANT_C_BODY;

/** Resolve A/B/C templates and the daily per-variant cap from app settings. */
export function variantConfigFromSettings(settings = {}) {
  const daily = Number.parseInt(settings.ab_daily_per_variant, 10);
  return {
    aSubject: String(settings.ab_variant_a_subject || '').trim(),
    aBody: String(settings.ab_variant_a_body || '').trim() || String(settings.ai_email_template || '').trim() || DEFAULT_EMAIL_TEMPLATE,
    bSubject: String(settings.ab_variant_b_subject || '').trim() || DEFAULT_VARIANT_B_SUBJECT,
    bBody: String(settings.ab_variant_b_body || '').trim() || DEFAULT_VARIANT_B_BODY,
    cSubject: String(settings.ab_variant_c_subject || '').trim() || DEFAULT_VARIANT_C_SUBJECT,
    cBody: String(settings.ab_variant_c_body || '').trim() || DEFAULT_VARIANT_C_BODY,
    dailyPerVariant: Number.isFinite(daily) && daily >= 0 ? daily : 10,
  };
}

export function buildDefaultVariants(
  experimentId,
  existingTemplate = DEFAULT_EMAIL_TEMPLATE,
  config = variantConfigFromSettings({})
) {
  return [
    {
      id: `${experimentId}_A`,
      experiment_id: experimentId,
      name: 'A',
      label: 'Existing',
      template_version: 'v1-existing',
      subject_template: config.aSubject || '',
      body_template: config.aBody || existingTemplate || DEFAULT_EMAIL_TEMPLATE,
      allocation_pct: 34,
    },
    {
      id: `${experimentId}_B`,
      experiment_id: experimentId,
      name: 'B',
      label: 'After-hours angle',
      template_version: 'v1-after-hours',
      subject_template: config.bSubject || DEFAULT_VARIANT_B_SUBJECT,
      body_template: config.bBody || VARIANT_B_BODY,
      allocation_pct: 33,
    },
    {
      id: `${experimentId}_C`,
      experiment_id: experimentId,
      name: 'C',
      label: 'Cost-of-missed-leads angle',
      template_version: 'v1-cost-missed',
      subject_template: config.cSubject || DEFAULT_VARIANT_C_SUBJECT,
      body_template: config.cBody || VARIANT_C_BODY,
      allocation_pct: 33,
    },
  ];
}

/**
 * Persisted variant for a lead while its experiment is active or paused.
 * Completed experiments stop applying, so unsent leads fall back to the default template.
 */
export async function resolveExperimentAssignment(db, companyId) {
  return db
    .prepare(
      `SELECT ea.experiment_id, ea.variant_id, ev.name AS variant_name,
              ev.template_version, ev.subject_template, ev.body_template
       FROM experiment_assignments ea
       JOIN experiments e ON e.id = ea.experiment_id
       JOIN experiment_variants ev ON ev.id = ea.variant_id
       WHERE ea.lead_id = ? AND e.status IN ('active', 'paused')
       ORDER BY e.started_at DESC
       LIMIT 1`
    )
    .bind(companyId)
    .first();
}

/** Prompt config whose INITIAL template is the variant body (settings step templates otherwise win). */
export function buildExperimentPromptConfig(settings, assignment) {
  const config = buildAiPromptConfig(settings);
  if (!assignment?.body_template) return config;
  return {
    ...config,
    stepTemplates: { ...config.stepTemplates, INITIAL: assignment.body_template },
  };
}

/** Apply the variant's exact subject to the INITIAL step of a generated sequence. */
export function applyExperimentVariant(generated, assignment) {
  if (!assignment?.subject_template) return generated;
  const initialStep = (generated?.steps || []).find((s) => s.step === 'INITIAL');
  if (initialStep?.email) initialStep.email.subject = assignment.subject_template;
  return generated;
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export async function assignEligibleLeads(db, experimentId, leadType = 'LSA') {
  const { results: variants } = await db
    .prepare('SELECT id, name FROM experiment_variants WHERE experiment_id = ? ORDER BY name ASC')
    .bind(experimentId)
    .all();

  if (!variants?.length) {
    return { assigned: 0, total_eligible: 0 };
  }

  // Eligible: LSA leads never assigned to this experiment and with no existing
  // INITIAL email that is unsent-but-prepared, queued, processing, or delivered.
  const { results: eligible } = await db
    .prepare(
      `SELECT c.id AS lead_id
       FROM companies c
       WHERE c.lead_type = ?
         AND NOT EXISTS (
           SELECT 1 FROM experiment_assignments ea
           WHERE ea.experiment_id = ? AND ea.lead_id = c.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM messages m
           WHERE m.company_id = c.id
             AND m.channel = 'EMAIL'
             AND m.direction = 'OUTBOUND'
             AND m.step = 'INITIAL'
             AND m.status <> 'FAILED'
             AND m.cancelled_at IS NULL
         )`
    )
    .bind(leadType, experimentId)
    .all();

  const leadIds = shuffleInPlace((eligible || []).map((r) => r.lead_id));
  if (leadIds.length === 0) {
    return { assigned: 0, total_eligible: 0 };
  }

  // Balance starting offset using existing assignment counts
  const { results: existingCounts } = await db
    .prepare(
      `SELECT variant_id, COUNT(*) AS cnt
       FROM experiment_assignments
       WHERE experiment_id = ?
       GROUP BY variant_id`
    )
    .bind(experimentId)
    .all();

  const countMap = new Map(variants.map((v) => [v.id, 0]));
  for (const row of existingCounts || []) {
    countMap.set(row.variant_id, Number(row.cnt || 0));
  }

  let assigned = 0;
  for (const leadId of leadIds) {
    // Pick variant with lowest current count
    let chosen = variants[0];
    for (const v of variants) {
      if ((countMap.get(v.id) || 0) < (countMap.get(chosen.id) || 0)) {
        chosen = v;
      }
    }
    const id = crypto.randomUUID();
    const result = await db
      .prepare(
        `INSERT INTO experiment_assignments (id, experiment_id, lead_id, variant_id)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(experiment_id, lead_id) DO NOTHING`
      )
      .bind(id, experimentId, leadId, chosen.id)
      .run();
    // A concurrent worker may have inserted this lead first; only count real inserts.
    if (Number(result?.meta?.changes || 0) > 0) {
      countMap.set(chosen.id, (countMap.get(chosen.id) || 0) + 1);
      assigned += 1;
    }
  }

  return { assigned, total_eligible: leadIds.length };
}

export async function getExperimentReport(db, experimentId) {
  const experiment = await db
    .prepare('SELECT * FROM experiments WHERE id = ?')
    .bind(experimentId)
    .first();

  if (!experiment) return null;

  const { results: variants } = await db
    .prepare('SELECT * FROM experiment_variants WHERE experiment_id = ? ORDER BY name ASC')
    .bind(experimentId)
    .all();

  const { results: stats } = await db
    .prepare(
      `SELECT
         ea.variant_id,
         COUNT(DISTINCT ea.lead_id) AS assigned_count,
         COUNT(DISTINCT CASE WHEN m.id IS NOT NULL THEN ea.lead_id END) AS generated_count,
         COUNT(DISTINCT CASE WHEN m.status IN ('SENT', 'OPENED', 'REPLIED') THEN ea.lead_id END) AS sent_count,
         COUNT(DISTINCT CASE WHEN m.status = 'FAILED' THEN ea.lead_id END) AS failed_count,
         COUNT(DISTINCT CASE WHEN m.sent_at IS NOT NULL AND EXISTS (
           SELECT 1 FROM messages r
           WHERE r.company_id = ea.lead_id
             AND r.channel = 'EMAIL'
             AND r.direction = 'INBOUND'
             AND COALESCE(r.is_bounce, 0) = 0
             AND r.created_at > m.sent_at
         ) THEN ea.lead_id END) AS unique_replies
       FROM experiment_assignments ea
       LEFT JOIN messages m
         ON m.company_id = ea.lead_id
        AND m.experiment_id = ea.experiment_id
        AND m.variant_id = ea.variant_id
        AND m.step = 'INITIAL'
        AND m.channel = 'EMAIL'
        AND m.direction = 'OUTBOUND'
       WHERE ea.experiment_id = ?
       GROUP BY ea.variant_id`
    )
    .bind(experimentId)
    .all();

  const statsMap = new Map((stats || []).map((s) => [s.variant_id, s]));

  const variantReports = (variants || []).map((v) => {
    const s = statsMap.get(v.id) || {};
    const assigned = Number(s.assigned_count || 0);
    const generated = Number(s.generated_count || 0);
    const sent = Number(s.sent_count || 0);
    const failed = Number(s.failed_count || 0);
    const uniqueReplies = Number(s.unique_replies || 0);
    const replyRate = sent > 0 ? Number(((uniqueReplies / sent) * 100).toFixed(1)) : 0;
    return {
      ...v,
      metrics: {
        assigned,
        generated,
        sent,
        failed,
        unique_replies: uniqueReplies,
        reply_rate_pct: replyRate,
      },
    };
  });

  return {
    ...experiment,
    variants: variantReports,
  };
}

/** Per-variant lead drilldown: initial-email status and replies that arrived after it was sent. */
export async function getExperimentLeads(db, experimentId, variantId = null) {
  const { results } = await db
    .prepare(
      `SELECT ea.lead_id, c.company_name, ea.variant_id, ev.name AS variant_name,
              ea.assigned_at, m.status AS initial_status, m.sent_at,
              (SELECT MIN(r.created_at) FROM messages r
               WHERE r.company_id = ea.lead_id
                 AND r.channel = 'EMAIL'
                 AND r.direction = 'INBOUND'
                 AND COALESCE(r.is_bounce, 0) = 0
                 AND m.sent_at IS NOT NULL
                 AND r.created_at > m.sent_at) AS reply_at
       FROM experiment_assignments ea
       JOIN companies c ON c.id = ea.lead_id
       JOIN experiment_variants ev ON ev.id = ea.variant_id
       LEFT JOIN messages m
         ON m.id = COALESCE(ea.initial_message_id, (
           SELECT x.id FROM messages x
           WHERE x.company_id = ea.lead_id
             AND x.experiment_id = ea.experiment_id
             AND x.variant_id = ea.variant_id
             AND x.step = 'INITIAL'
             AND x.channel = 'EMAIL'
             AND x.direction = 'OUTBOUND'
           ORDER BY x.created_at DESC LIMIT 1
         ))
       WHERE ea.experiment_id = ?
         AND (? IS NULL OR ea.variant_id = ?)
       ORDER BY c.company_name ASC`
    )
    .bind(experimentId, variantId, variantId)
    .all();
  return results || [];
}

const LEAD_TYPES = ['LSA'];

export function createExperimentsRouter() {
  const router = new Hono();

  router.get('/', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM experiments ORDER BY created_at DESC'
    ).all();

    const reports = [];
    for (const exp of results || []) {
      const report = await getExperimentReport(c.env.DB, exp.id);
      if (report) reports.push(report);
    }

    return c.json({ experiments: reports });
  });

  router.get('/:id', async (c) => {
    const report = await getExperimentReport(c.env.DB, c.req.param('id'));
    if (!report) return c.json({ error: 'Experiment not found' }, 404);
    return c.json({ experiment: report });
  });

  router.get('/:id/leads', async (c) => {
    const id = c.req.param('id');
    const exp = await c.env.DB.prepare('SELECT id FROM experiments WHERE id = ?').bind(id).first();
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    const variantId = c.req.query('variant_id') || null;
    const leads = await getExperimentLeads(c.env.DB, id, variantId);
    return c.json({ leads });
  });

  router.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const id = crypto.randomUUID();
    const name = String(body.name || 'LSA Initial Email A/B/C').trim();
    const leadType = String(body.lead_type || 'LSA').trim().toUpperCase();
    if (!LEAD_TYPES.includes(leadType)) {
      return c.json({ error: 'lead_type must be LSA' }, 400);
    }

    const { results: settingRows } = await c.env.DB.prepare(
      "SELECT key, value FROM app_settings WHERE key = 'ai_email_template' OR key LIKE 'ab_%'"
    ).all();
    const settingsMap = Object.fromEntries((settingRows || []).map((r) => [r.key, r.value]));

    await c.env.DB.prepare(
      `INSERT INTO experiments (id, name, lead_type, scope, status)
       VALUES (?, ?, ?, 'initial', 'draft')`
    )
      .bind(id, name, leadType)
      .run();

    const variants = buildDefaultVariants(
      id,
      settingsMap.ai_email_template || DEFAULT_EMAIL_TEMPLATE,
      variantConfigFromSettings(settingsMap)
    );
    for (const v of variants) {
      await c.env.DB.prepare(
        `INSERT INTO experiment_variants
         (id, experiment_id, name, label, template_version, subject_template, body_template, allocation_pct)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          v.id,
          v.experiment_id,
          v.name,
          v.label,
          v.template_version,
          v.subject_template,
          v.body_template,
          v.allocation_pct
        )
        .run();
    }

    const report = await getExperimentReport(c.env.DB, id);
    return c.json({ experiment: report }, 201);
  });

  router.post('/:id/start', async (c) => {
    const id = c.req.param('id');
    const exp = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?').bind(id).first();
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    if (exp.status !== 'draft') {
      return c.json({ error: 'Only draft experiments can be started' }, 409);
    }

    const assignResult = await assignEligibleLeads(c.env.DB, id, exp.lead_type);
    await c.env.DB.prepare(
      `UPDATE experiments
       SET status = 'active',
           started_at = COALESCE(started_at, datetime('now')),
           paused_at = NULL
       WHERE id = ?`
    )
      .bind(id)
      .run();

    const report = await getExperimentReport(c.env.DB, id);
    return c.json({ experiment: report, assignment: assignResult });
  });

  router.post('/:id/assign', async (c) => {
    const id = c.req.param('id');
    const exp = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?').bind(id).first();
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    if (!['active', 'paused'].includes(exp.status)) {
      return c.json({ error: 'Leads can only be assigned to active or paused experiments' }, 409);
    }
    const assignResult = await assignEligibleLeads(c.env.DB, id, exp.lead_type);
    const report = await getExperimentReport(c.env.DB, id);
    return c.json({ experiment: report, assignment: assignResult });
  });

  router.post('/:id/pause', async (c) => {
    const id = c.req.param('id');
    const exp = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?').bind(id).first();
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    if (exp.status !== 'active') {
      return c.json({ error: 'Only active experiments can be paused' }, 409);
    }
    await c.env.DB.prepare(
      `UPDATE experiments SET status = 'paused', paused_at = datetime('now') WHERE id = ?`
    )
      .bind(id)
      .run();
    const report = await getExperimentReport(c.env.DB, id);
    return c.json({ experiment: report });
  });

  router.post('/:id/resume', async (c) => {
    const id = c.req.param('id');
    const exp = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?').bind(id).first();
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    if (exp.status !== 'paused') {
      return c.json({ error: 'Only paused experiments can be resumed' }, 409);
    }
    await c.env.DB.prepare(
      `UPDATE experiments SET status = 'active', paused_at = NULL WHERE id = ?`
    )
      .bind(id)
      .run();
    const report = await getExperimentReport(c.env.DB, id);
    return c.json({ experiment: report });
  });

  router.post('/:id/complete', async (c) => {
    const id = c.req.param('id');
    const exp = await c.env.DB.prepare('SELECT * FROM experiments WHERE id = ?').bind(id).first();
    if (!exp) return c.json({ error: 'Experiment not found' }, 404);
    if (!['active', 'paused'].includes(exp.status)) {
      return c.json({ error: 'Only active or paused experiments can be completed' }, 409);
    }
    await c.env.DB.prepare(
      `UPDATE experiments SET status = 'completed', completed_at = datetime('now') WHERE id = ?`
    )
      .bind(id)
      .run();
    const report = await getExperimentReport(c.env.DB, id);
    return c.json({ experiment: report });
  });

  return router;
}

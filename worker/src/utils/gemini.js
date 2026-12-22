const STEPS = ['INITIAL', 'FU_3D', 'FU_7D', 'FU_14D', 'FU_21D'];

const SEQUENCE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    steps: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          step: { type: 'STRING', enum: STEPS },
          email: {
            type: 'OBJECT',
            properties: {
              subject: { type: 'STRING' },
              body: { type: 'STRING' },
            },
            required: ['subject', 'body'],
          },
          linkedin: {
            type: 'OBJECT',
            properties: {
              connection_note: { type: 'STRING' },
              post_accept_dm: { type: 'STRING' },
            },
            required: ['connection_note', 'post_accept_dm'],
          },
          sms: {
            type: 'OBJECT',
            properties: {
              body: { type: 'STRING' },
            },
            required: ['body'],
          },
        },
        required: ['step', 'email', 'linkedin', 'sms'],
      },
    },
  },
  required: ['steps'],
};

const DOCX_EXTRACT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    rows: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          company_name: { type: 'STRING' },
          website: { type: 'STRING' },
          sector: { type: 'STRING' },
          sub_sector: { type: 'STRING' },
          location_raw: { type: 'STRING' },
          company_phone: { type: 'STRING' },
          tier: { type: 'STRING' },
          signal_or_why: { type: 'STRING' },
          angle: { type: 'STRING' },
          arabic_name: { type: 'STRING' },
          full_name: { type: 'STRING' },
          role_title: { type: 'STRING' },
          email: { type: 'STRING' },
          linkedin_url: { type: 'STRING' },
          personal_phone: { type: 'STRING' },
          notes: { type: 'STRING' },
        },
        required: ['company_name'],
      },
    },
  },
  required: ['rows'],
};

export const DEFAULT_GEMINI_PROMPT_CONFIG = {
  systemInstructions:
    'You are a senior B2B outbound strategist at Co-Ventech (software QA, AI engineering, cybersecurity, and product delivery).\nGenerate a cohesive 5-step outreach sequence (INITIAL, FU_3D, FU_7D, FU_14D, FU_21D) for home-service contractors running Google Local Services Ads. Each step follows its own saved template. Only the initial email uses the LSA hook; follow-ups stay short and do not repeat it.',
  personaSlot1:
    'Persona Slot 1 (Pain Owner): Focus on operational bottlenecks, QA velocity, engineering delivery risk, or security testing friction.',
  personaSlot2:
    'Persona Slot 2 (Economic Buyer / Decision Maker): Focus on ROI, time-to-market, cost predictability, compliance, and executive SLA outcomes.',
  personaSlotOther:
    'Persona Slot {{slot}} ({{persona_label}}): Tailor messaging specifically to their title ({{role_title}}) and cross-functional impact.',
  emailConstraints:
    'Concise B2B subject line (<60 chars) + personalized body (<150 words) referencing signal/angle/context.',
  linkedinConstraints:
    '"connection_note" MUST be <= 280 characters (no fluff). "post_accept_dm" is a conversational follow-up DM (<90 words).',
  smsConstraints: 'Direct, respectful mobile/WhatsApp message (<45 words).',
  injectedContextFields: [
    'company_name',
    'arabic_name',
    'website',
    'sector',
    'region_bucket',
    'tier',
    'signal_or_why',
    'angle',
    'custom_context',
    'prior_history',
    'contact_name',
    'role_title',
    'persona_guidance',
  ],
};

export const DEFAULT_STEP_TEMPLATES = {
  INITIAL: `Subject: {{Company}} — missed LSA leads?
Hi {{FirstName | "there"}},

Saw {{Company}} is running Google Local Services Ads.

Every time you're busy on a job, a customer messages you, gets no reply, and goes to your competitor.

That's your money building someone else's business.

LSA Pro answers your every customer within seconds, day or night, and books qualified jobs on your calendar.

Stop losing the leads you already paid for.

Open to a quick demo this week?

{{SenderName}}
Co-Ventech

Reply "stop" if not relevant.`,

  FU_3D: `Subject: Re: {{Company}} — missed LSA leads?
Hi {{FirstName | "there"}},

I won't ask if you saw my last email.

What's holding this back? You already answer every LSA lead fast, the timing is off, or someone else handles your ads?

A one word reply is enough, and I'll take it from there.

{{SenderName}}
Co-Ventech

Reply "stop" if not relevant.`,

  FU_7D: `Subject: Re: {{Company}} — paid leads going elsewhere
Hi {{FirstName | "there"}},

Every week of slow replies is another week of paid leads going to someone else.

If now is too busy, no problem.

I'll check back on {{NextFollowUpDate}} unless you'd rather pick a different day.

{{CalendlyLink}}

{{SenderName}}
Co-Ventech

Reply "stop" if not relevant.`,

  FU_14D: `Subject: Re: {{Company}} — should I close your file?
Hi {{FirstName | "there"}},

I haven't heard back, so I'm guessing missed LSA leads aren't a priority right now.

If that's right, just tell me and I'll close your file.

If they are, reply "video" and I'll send it today.

{{SenderName}}
Co-Ventech

Reply "stop" if not relevant.`,

  FU_21D: `Subject: Closing the loop — {{Company}}
Hi {{FirstName | "there"}},

I'll close the loop for now so I don't keep landing in your inbox.

If missed LSA leads become a priority, reply "video" and I'll send a short walkthrough.

{{SenderName}}
Co-Ventech

Reply "stop" if not relevant.`,
};

export const DEFAULT_EMAIL_TEMPLATE = DEFAULT_STEP_TEMPLATES.INITIAL;

export const DEFAULT_VARIANT_B_SUBJECT = 'Your 2:00 am LSA Messages';
export const DEFAULT_VARIANT_B_BODY = `Hi [First Name],

When a customer messages [Company] through Google Local Services Ads at 10 p.m., how long until they get a reply?

If the answer is "tomorrow morning," that customer has probably already hired someone else.

LSA Pro answers every LSA message within seconds, day or night, and books qualified jobs on your calendar.

Your ads keep working after hours, and now your replies can too.

Open to a quick demo this week?

[Your Name]

Reply "stop" if not relevant.`;

export const DEFAULT_VARIANT_C_SUBJECT = 'You paid for that lead';
export const DEFAULT_VARIANT_C_BODY = `Hi [First Name],

Saw [Company] is running Google Local Services Ads.

You pay Google for every lead, whether you answer it or not.

So every message that sits unanswered while you're on a job is money spent for nothing.

Miss a few a month, and your competitor is getting jobs you paid for.

LSA Pro answers every LSA message within seconds, day or night, and books qualified jobs on your calendar.

Mind if I share a short video?

[Your Name]

Reply "stop" if not relevant.`;

const FOLLOW_UP_EMAIL_TEMPLATE = DEFAULT_STEP_TEMPLATES.FU_7D;

const OPT_OUT_LINE = 'Reply "stop" if not relevant.';

function parseCustomContext(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
}

/** Deterministic industry resolution — never let the model invent a sector. */
export function resolveIndustry(company = {}) {
  if (company.sector && String(company.sector).trim()) return String(company.sector).trim();
  if (company.sub_sector && String(company.sub_sector).trim()) return String(company.sub_sector).trim();
  const ctx = parseCustomContext(company.custom_context);
  for (const key of ['Vertical', 'vertical', 'Industry', 'industry', 'Category', 'category']) {
    if (ctx[key] && String(ctx[key]).trim()) return String(ctx[key]).trim();
  }
  return 'this space';
}

/**
 * Safe default for the opening hiring clause. Gemini replaces this with the
 * lead's specific roles/focus from signal_or_why when available.
 */
export function resolveHiringDetail(company = {}) {
  const signal = String(company.signal_or_why || '').replace(/\s+/g, ' ').trim();
  if (signal && signal.length <= 90) return signal.replace(/[.]+$/, '');
  return 'engineering roles focused on quality, testing, and delivery';
}

function firstName(contact = {}) {
  return String(contact.full_name || '').trim().split(/\s+/)[0] || 'there';
}

function nextMondayLabel() {
  const date = new Date();
  const day = date.getDay();
  const offset = (8 - day) % 7 || 7;
  date.setDate(date.getDate() + offset);
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

export function resolveStepTemplate(settings = {}, step = 'INITIAL') {
  const key = `ai_template_${String(step).toLowerCase()}`;
  const value = settings[key] || settings?.stepTemplates?.[step];
  return String(value || DEFAULT_STEP_TEMPLATES[step] || DEFAULT_STEP_TEMPLATES.INITIAL).trim();
}

/**
 * Render the reference exemplar with the lead's known values so the model follows
 * the structure. Unknown values are already degraded, never left as braces.
 */
export function buildEmailTemplateExemplar({
  company = {},
  contact = {},
  senderName = 'Co-Ventech Team',
  step = 'INITIAL',
  template = '',
  calendlyLink = '',
} = {}) {
  const base = String(template || '').trim() || DEFAULT_STEP_TEMPLATES[step] || DEFAULT_EMAIL_TEMPLATE;
  return base
    .replace(/\{\{Company\}\}/gi, company.company_name || 'the company')
    .replace(/\[Company\]/gi, company.company_name || 'the company')
    .replace(/\[First Name\]/gi, firstName(contact))
    .replace(/\[Your Name\]/gi, senderName || 'Co-Ventech Team')
    .replace(/\{\{FirstName\s*\|\s*"there"\}\}/gi, firstName(contact))
    .replace(/\{\{FirstName\}\}/gi, firstName(contact))
    .replace(/\{\{Industry\}\}/gi, resolveIndustry(company))
    .replace(/\{\{HiringDetail\}\}/gi, resolveHiringDetail(company))
    .replace(/\{\{RoleTitle\}\}/gi, contact.role_title || 'Operations lead')
    .replace(/\{\{City\}\}/gi, company.city || company.location_raw || 'your area')
    .replace(/\{\{NextFollowUpDate\}\}/gi, nextMondayLabel())
    .replace(/\{\{CalendlyLink\}\}/gi, calendlyLink || '[Calendly link]')
    .replace(/\{\{SenderName\}\}/gi, senderName || 'Co-Ventech Team');
}

/** Split a leading "Subject:" line from the rendered email body. */
export function splitTemplateOutput(rendered, fallbackSubject = '') {
  const lines = String(rendered || '').split('\n');
  if (/^Subject:\s*/i.test(lines[0] || '')) {
    return {
      subject: lines[0].replace(/^Subject:\s*/i, '').trim() || fallbackSubject,
      body: lines.slice(1).join('\n').replace(/^\s*\n/, ''),
    };
  }
  return { subject: fallbackSubject, body: String(rendered || '') };
}

export function buildAiPromptConfig(settings = {}) {
  let fields = DEFAULT_GEMINI_PROMPT_CONFIG.injectedContextFields;
  const rawFields =
    settings.ai_injected_context_fields ?? settings.gemini_injected_context_fields;
  if (rawFields) {
    try {
      const parsed = typeof rawFields === 'string' ? JSON.parse(rawFields) : rawFields;
      if (Array.isArray(parsed)) fields = parsed;
    } catch {
      // Keep default array on malformed JSON
    }
  }
  return {
    systemInstructions:
      settings.ai_system_instructions ||
      settings.gemini_system_instructions ||
      DEFAULT_GEMINI_PROMPT_CONFIG.systemInstructions,
    personaSlot1:
      settings.ai_persona_slot1 ||
      settings.gemini_persona_slot1 ||
      DEFAULT_GEMINI_PROMPT_CONFIG.personaSlot1,
    personaSlot2:
      settings.ai_persona_slot2 ||
      settings.gemini_persona_slot2 ||
      DEFAULT_GEMINI_PROMPT_CONFIG.personaSlot2,
    personaSlotOther:
      settings.ai_persona_slot_other ||
      settings.gemini_persona_slot_other ||
      DEFAULT_GEMINI_PROMPT_CONFIG.personaSlotOther,
    emailConstraints:
      settings.ai_email_constraints ||
      settings.gemini_email_constraints ||
      DEFAULT_GEMINI_PROMPT_CONFIG.emailConstraints,
    linkedinConstraints:
      settings.ai_linkedin_constraints ||
      settings.gemini_linkedin_constraints ||
      DEFAULT_GEMINI_PROMPT_CONFIG.linkedinConstraints,
    smsConstraints:
      settings.ai_sms_constraints ||
      settings.gemini_sms_constraints ||
      DEFAULT_GEMINI_PROMPT_CONFIG.smsConstraints,
    injectedContextFields: fields,
    calendlyLink: settings.calendly_link || '',
    stepTemplates: Object.fromEntries(
      STEPS.map((step) => [
        step,
        settings[`ai_template_${step.toLowerCase()}`] || DEFAULT_STEP_TEMPLATES[step],
      ])
    ),
  };
}

export const buildGeminiPromptConfig = buildAiPromptConfig;

function buildPersonaGuidance(contact, promptConfig = DEFAULT_GEMINI_PROMPT_CONFIG) {
  if (contact.persona_slot === 1) {
    return promptConfig.personaSlot1 || DEFAULT_GEMINI_PROMPT_CONFIG.personaSlot1;
  }
  if (contact.persona_slot === 2) {
    return promptConfig.personaSlot2 || DEFAULT_GEMINI_PROMPT_CONFIG.personaSlot2;
  }
  const tpl = promptConfig.personaSlotOther || DEFAULT_GEMINI_PROMPT_CONFIG.personaSlotOther;
  return tpl
    .replace(/\{\{slot\}\}/g, String(contact.persona_slot))
    .replace(/\{\{persona_label\}\}/g, contact.persona_label || 'Stakeholder')
    .replace(/\{\{role_title\}\}/g, contact.role_title || 'Stakeholder');
}

export function buildSequencePrompt({
  company,
  contact,
  customPrompt,
  systemInstructions = '',
  emailTemplate = '',
  senderName = 'Co-Ventech Team',
  priorHistorySummary = '',
  promptConfig = DEFAULT_GEMINI_PROMPT_CONFIG,
}) {
  const customContextStr =
    typeof company.custom_context === 'string'
      ? company.custom_context
      : JSON.stringify(company.custom_context || {});

  const enabled = new Set(
    promptConfig.injectedContextFields || DEFAULT_GEMINI_PROMPT_CONFIG.injectedContextFields
  );
  const baseInstructions =
    (systemInstructions && systemInstructions.trim()) ||
    promptConfig.systemInstructions ||
    DEFAULT_GEMINI_PROMPT_CONFIG.systemInstructions;

  const companyLines = [];
  if (enabled.has('company_name')) {
    const arabicSuffix = enabled.has('arabic_name') && company.arabic_name ? ` (${company.arabic_name})` : '';
    companyLines.push(`- Company: ${company.company_name}${arabicSuffix}`);
  } else if (enabled.has('arabic_name') && company.arabic_name) {
    companyLines.push(`- Arabic Name: ${company.arabic_name}`);
  }
  if (enabled.has('website')) companyLines.push(`- Website: ${company.website || 'N/A'}`);
  if (enabled.has('sector')) {
    companyLines.push(`- Sector: ${company.sector}${company.sub_sector ? ` / ${company.sub_sector}` : ''}`);
  }
  if (enabled.has('region_bucket')) {
    companyLines.push(
      `- Region / Location: ${[company.city, company.location_raw, company.country].filter(Boolean).join(' · ') || 'N/A'}`
    );
  }
  if (enabled.has('tier')) companyLines.push(`- Tier: ${company.tier || 'Standard'}`);
  if (enabled.has('signal_or_why')) companyLines.push(`- Signal / Why Now: ${company.signal_or_why || 'N/A'}`);
  if (enabled.has('angle')) companyLines.push(`- Outreach Angle: ${company.angle || 'N/A'}`);
  if (enabled.has('custom_context')) {
    companyLines.push(`- Custom Tracker Context (inject relevant facts naturally): ${customContextStr}`);
  }

  const contactLines = [];
  if (enabled.has('contact_name')) contactLines.push(`- Name: ${contact.full_name || 'there'}`);
  if (enabled.has('role_title')) contactLines.push(`- Role Title: ${contact.role_title || 'Leader'}`);
  if (enabled.has('persona_guidance')) contactLines.push(`- ${buildPersonaGuidance(contact, promptConfig)}`);

  const stepTemplateBlock = STEPS.map((step) => {
    const configured = promptConfig.stepTemplates?.[step];
    const template =
      configured ||
      (step === 'INITIAL' ? emailTemplate : '') ||
      DEFAULT_STEP_TEMPLATES[step];
    const rendered = buildEmailTemplateExemplar({
      company,
      contact,
      senderName,
      step,
      template,
      calendlyLink: promptConfig.calendlyLink,
    });
    return `${step}:\n${rendered}`;
  }).join('\n\n');

  return `${baseInstructions}
STEP EMAIL TEMPLATES — use the matching template for each step. Do not reuse the INITIAL body for follow-ups:
${stepTemplateBlock}

EMAIL RULES:
- Use the lead data above only. Never invent a fact, metric, sector, role, or name; degrade the sentence instead.
- Each step must follow its own template's structure, greeting, CTA, and sign-off. Follow-ups must be shorter and must not repeat the INITIAL hook.
- Personalize only with the lead's company, job title, city/location, and first name. Do not mention industry when the lead has none.
- The final line MUST appear verbatim at the end of every EMAIL body: ${OPT_OUT_LINE}
- Subject lines are yours to write from the company and location, under 60 characters, no clickbait.
- Keep the sign-off name exactly "${senderName || 'Co-Ventech Team'}" and the company line "Co-Ventech".
${companyLines.length > 0 ? `\nCOMPANY PROFILE:\n${companyLines.join('\n')}\n` : ''}
${enabled.has('prior_history') && priorHistorySummary ? `PRIOR OUTREACH HISTORY (avoid repeating the same wording; adapt based on opens/replies):
${priorHistorySummary.slice(0, 6000)}
` : ''}
${contactLines.length > 0 ? `TARGET CONTACT:\n${contactLines.join('\n')}\n` : ''}
CHANNEL CONSTRAINTS:
- EMAIL: ${promptConfig.emailConstraints || DEFAULT_GEMINI_PROMPT_CONFIG.emailConstraints}
- LINKEDIN: ${promptConfig.linkedinConstraints || DEFAULT_GEMINI_PROMPT_CONFIG.linkedinConstraints}
- SMS: ${promptConfig.smsConstraints || DEFAULT_GEMINI_PROMPT_CONFIG.smsConstraints}
${customPrompt ? `\nADDITIONAL USER INSTRUCTIONS:\n${customPrompt}\n` : ''}
Return valid JSON matching the schema with all 5 steps: INITIAL, FU_3D, FU_7D, FU_14D, FU_21D.`;
}

export function buildDeterministicFallbackSequence({ company, contact, customPrompt, emailTemplate = '', senderName = 'Co-Ventech Team', promptConfig = DEFAULT_GEMINI_PROMPT_CONFIG, calendlyLink = '' }) {
  const firstName = (contact.full_name || 'there').split(' ')[0];
  const ctx =
    typeof company.custom_context === 'string'
      ? JSON.parse(company.custom_context || '{}')
      : company.custom_context || {};
  const signal = company.signal_or_why || ctx.Signal || ctx.Why || `${company.sector} growth initiatives`;
  const angle = company.angle || ctx.Angle || 'accelerating QA & engineering reliability';
  const personaHook =
    contact.persona_slot === 1
      ? 'eliminating release bottlenecks and manual regression overhead'
      : contact.persona_slot === 2
        ? 'protecting delivery ROI and enterprise release SLAs'
        : `supporting ${contact.role_title || 'your team'} on upcoming product milestones`;

  const initialEmail = splitTemplateOutput(
    buildEmailTemplateExemplar({
      company,
      contact,
      senderName,
      step: 'INITIAL',
      template: emailTemplate,
    }),
    `${company.company_name} — quick question`
  );
  const followUpEmail = splitTemplateOutput(
    buildEmailTemplateExemplar({
      company,
      contact,
      senderName,
      step: 'FU_7D',
      template: emailTemplate,
    }),
    `Re: ${company.company_name} — quick follow-up`
  );

  const sequence = {
    source: 'deterministic_fallback',
    steps: [
      {
        step: 'INITIAL',
        email: {
          subject: initialEmail.subject,
          body: initialEmail.body,
        },
        linkedin: {
          connection_note: `Hi ${firstName}, saw ${company.company_name}'s momentum around ${signal.slice(0, 60)}. Would love to connect and share notes on ${personaHook.slice(0, 60)}.`.slice(0, 290),
          post_accept_dm: `Thanks for connecting, ${firstName}! Quick question — as ${company.company_name} scales ${signal}, how are you currently handling ${personaHook}? Happy to share a 2-minute benchmark from ${company.sector}.`,
        },
        sms: {
          body: `Hi ${firstName}, Co-Ventech here — saw ${company.company_name}'s ${signal.slice(0, 40)}. Worth a quick chat on ${angle.slice(0, 40)}?`,
        },
      },
      {
        step: 'FU_3D',
        email: {
          subject: `Quick 3-day follow-up — ${company.company_name}`,
          body: followUpEmail.body,
        },
        linkedin: {
          connection_note: `Hi ${firstName}, quick 3-day follow-up on my note about ${company.company_name}. Worth connecting?`,
          post_accept_dm: `Hi ${firstName}, just circling back after 3 days — is missed or late LSA call follow-up something your team is working on?`,
        },
        sms: {
          body: `Hi ${firstName}, quick 3-day follow-up from Co-Ventech on ${company.company_name}. Can I send a short note?`,
        },
      },
      {
        step: 'FU_7D',
        email: {
          subject: followUpEmail.subject,
          body: followUpEmail.body,
        },
        linkedin: {
          connection_note: `Following up on my invite, ${firstName} — happy to connect around ${company.sector} delivery & QA benchmarks.`,
          post_accept_dm: `Hi ${firstName}, circling back briefly — would a 1-page ${company.sector} case study on ${angle} be useful for your team right now?`,
        },
        sms: {
          body: `Hi ${firstName}, quick follow-up from Co-Ventech on ${company.company_name}'s ${angle.slice(0, 35)}. Can I send a short brief?`,
        },
      },
      {
        step: 'FU_14D',
        email: {
          subject: `${company.sector} benchmark for ${company.company_name}`,
          body: followUpEmail.body,
        },
        linkedin: {
          connection_note: `Hi ${firstName}, sharing a quick ${company.region_bucket} ${company.sector} engineering benchmark — would love to connect.`,
          post_accept_dm: `Hey ${firstName}, we just wrapped a ${company.sector} engagement tackling ${signal}. Happy to share the 3 takeaways if helpful.`,
        },
        sms: {
          body: `Hi ${firstName} — sharing a quick ${company.sector} QA benchmark relevant to ${company.company_name}. Open to a 10-min call next week?`,
        },
      },
      {
        step: 'FU_21D',
        email: {
          subject: `Closing the loop — ${company.company_name}`,
          body: followUpEmail.body,
        },
        linkedin: {
          connection_note: `Hi ${firstName}, closing the loop here — always glad to stay connected in ${company.sector}!`,
          post_accept_dm: `Hi ${firstName}, closing the loop for now so I don't spam you. Reach out anytime if ${company.company_name} needs extra QA or AI engineering capacity.`,
        },
        sms: {
          body: `Hi ${firstName}, closing the loop for now on Co-Ventech. Ping me anytime if ${company.company_name} needs QA/AI engineering support!`,
        },
      },
    ],
  };

  for (const step of sequence.steps) {
    const configured = promptConfig.stepTemplates?.[step.step];
    const template =
      configured ||
      (step.step === 'INITIAL' && emailTemplate ? emailTemplate : '') ||
      DEFAULT_STEP_TEMPLATES[step.step];
    const rendered = splitTemplateOutput(
      buildEmailTemplateExemplar({
        company,
        contact,
        senderName,
        step: step.step,
        template,
        calendlyLink,
      })
    );
    step.email = { subject: rendered.subject, body: rendered.body };
  }

  if (customPrompt) {
    const adjustment = String(customPrompt).replace(/\s+/g, ' ').trim().slice(0, 140);
    for (const step of sequence.steps) {
      const note = `Requested adjustment: ${adjustment}`;
      step.email.body = step.email.body.includes(OPT_OUT_LINE)
        ? step.email.body.replace(OPT_OUT_LINE, `${note}\n\n${OPT_OUT_LINE}`)
        : `${step.email.body}\n\n${note}`;
      step.linkedin.connection_note = `${step.linkedin.connection_note} [Requested: ${adjustment}]`.slice(
        0,
        280
      );
      step.linkedin.post_accept_dm += ` Requested adjustment: ${adjustment}`;
      step.sms.body = `${step.sms.body} [${adjustment}]`;
    }
  }

  return sequence;
}

/**
 * Call Gemini API with Structured Outputs for a full 4-step x 3-channel sequence.
 * Falls back gracefully to deterministic structured generation when GEMINI_API_KEY is unset.
 */
export async function generateFullSequenceWithGemini({
  apiKey,
  model = 'gemini-flash-lite-latest',
  company,
  contact,
  customPrompt = null,
  systemInstructions = '',
  emailTemplate = '',
  senderName = 'Co-Ventech Team',
  priorHistorySummary = '',
  promptConfig = DEFAULT_GEMINI_PROMPT_CONFIG,
}) {
  if (!apiKey) {
    return buildDeterministicFallbackSequence({ company, contact, customPrompt, emailTemplate, senderName, promptConfig, calendlyLink: promptConfig?.calendlyLink });
  }

  const prompt = buildSequencePrompt({
    company,
    contact,
    customPrompt,
    systemInstructions,
    emailTemplate,
    senderName,
    priorHistorySummary,
    promptConfig,
  });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const requestBody = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: SEQUENCE_RESPONSE_SCHEMA,
      temperature: 0.65,
    },
  });

  const transientStatuses = new Set([429, 500, 502, 503, 504]);
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20000),
        body: requestBody,
      });

      if (!response.ok) {
        const errText = await response.text();
        const err = new Error(`Gemini API error (${response.status}): ${errText}`);
        err.status = response.status;
        if (!transientStatuses.has(response.status)) throw err;
        lastError = err;
      } else {
        const data = await response.json();
        const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawJson) throw new Error('Gemini API returned empty structured output');
        const parsed = JSON.parse(rawJson);
        return {
          source: 'gemini_api',
          steps: parsed.steps || [],
        };
      }
    } catch (err) {
      // Auth / bad-request errors must surface; transient ones are retried.
      if (err.status && !transientStatuses.has(err.status)) throw err;
      lastError = err;
    }

    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 800));
    }
  }

  // Gemini stayed overloaded: keep the user unblocked with structured drafts.
  return {
    ...buildDeterministicFallbackSequence({ company, contact, customPrompt, emailTemplate, senderName, promptConfig, calendlyLink: promptConfig?.calendlyLink }),
    source: 'deterministic_fallback',
    fallback_reason: 'gemini_unavailable',
    warning: lastError?.message || 'Gemini unavailable',
  };
}

/**
 * Extract structured lead rows from unstructured DOCX plain text via Gemini (with line-based fallback).
 */
export async function extractLeadsFromDocxText({ apiKey, model = 'gemini-flash-lite-latest', text = '' }) {
  if (!apiKey) {
    // Deterministic parser for structured paragraphs/tables in DOCX text
    const blocks = text
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
    const rows = [];
    for (const block of blocks) {
      const companyMatch = block.match(/(?:Company|Organization|Account)\s*:\s*(.+)/i);
      if (!companyMatch) continue;
      const getVal = (label) => {
        const m = block.match(new RegExp(`${label}\\s*:\\s*(.+)`, 'i'));
        return m ? m[1].trim() : '';
      };
      rows.push({
        company_name: companyMatch[1].trim(),
        website: getVal('Website|Domain|URL'),
        sector: getVal('Sector|Industry') || 'Technology',
        location_raw: getVal('Location|Country|City'),
        company_phone: getVal('Company Phone|Switchboard|HQ Phone'),
        tier: getVal('Tier'),
        signal_or_why: getVal('Signal|Why'),
        angle: getVal('Angle'),
        arabic_name: getVal('Arabic|Arabic Name'),
        full_name: getVal('Contact|Name|Full Name'),
        role_title: getVal('Role|Title'),
        email: getVal('Email'),
        linkedin_url: getVal('LinkedIn'),
        personal_phone: getVal('Personal Phone|Mobile|Direct'),
        notes: getVal('Notes|Context'),
      });
    }
    return { source: 'deterministic_fallback', rows };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = `Extract all B2B lead records from this document text into structured rows. Preserve company phone separately from personal/direct mobile phones.\n\nDOCUMENT TEXT:\n${text.slice(
    0,
    24000
  )}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: DOCX_EXTRACT_SCHEMA,
        temperature: 0.1,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini DOCX extraction error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  const parsed = JSON.parse(rawJson || '{"rows":[]}');
  return { source: 'gemini_api', rows: parsed.rows || [] };
}

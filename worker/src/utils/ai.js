import {
  buildAiPromptConfig,
  buildDeterministicFallbackSequence,
  buildSequencePrompt,
  generateFullSequenceWithGemini,
} from './gemini.js';

export { buildAiPromptConfig };

const STEPS = ['INITIAL', 'FU_3D', 'FU_7D', 'FU_14D', 'FU_21D'];
const OPT_OUT_LINE = 'Reply "stop" if not relevant.';
const TRANSIENT = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

function parseJsonObject(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  if (!raw) throw new Error('AI returned an empty response');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  return JSON.parse(start >= 0 && end > start ? raw.slice(start, end + 1) : raw);
}

/**
 * Enforce the template contract even if the model forgets a step, a channel, or
 * the opt-out line. Missing content is filled from the deterministic template so
 * a malformed response never leaves the UI with a broken draft.
 */
export function enforceSequence(parsed, fallback, senderName = 'Co-Ventech Team') {
  const byStep = new Map((Array.isArray(parsed?.steps) ? parsed.steps : []).map((s) => [s.step, s]));
  const steps = STEPS.map((stepName) => {
    const base = (fallback.steps || []).find((s) => s.step === stepName) || {};
    const got = byStep.get(stepName) || {};
    const emailBody = String(got.email?.body || base.email?.body || '').trim();
    return {
      step: stepName,
      email: {
        subject: String(got.email?.subject || base.email?.subject || '').trim(),
        body: emailBody.includes(OPT_OUT_LINE) ? emailBody : `${emailBody}\n\n${OPT_OUT_LINE}`.trim(),
      },
      linkedin: {
        connection_note: String(got.linkedin?.connection_note || base.linkedin?.connection_note || '').slice(0, 300),
        post_accept_dm: String(got.linkedin?.post_accept_dm || base.linkedin?.post_accept_dm || ''),
      },
      sms: {
        body: String(got.sms?.body || base.sms?.body || ''),
      },
    };
  });

  const signOff = `Best,\n${senderName}\nCo-Ventech`;
  for (const step of steps) {
    if (!step.email.body.includes(senderName)) {
      step.email.body = step.email.body.replace(OPT_OUT_LINE, `${signOff}\n\n${OPT_OUT_LINE}`);
    }
    if (!step.email.subject) {
      step.email.subject = `${step.step === 'INITIAL' ? '' : 'Re: '}${fallback.steps?.[0]?.email?.subject || 'Quick question'}`;
    }
  }
  return steps;
}

async function callDeepSeek({ apiKey, model, prompt, timeoutMs = 60000 }) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                'You are a JSON-only API. Return a single JSON object. No markdown, no commentary.',
            },
            { role: 'user', content: prompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.6,
          max_tokens: 6000,
          reasoning_effort: 'low',
          stream: false,
        }),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const err = new Error(`DeepSeek API error (${response.status}): ${errText.slice(0, 300)}`);
        err.status = response.status;
        if (!TRANSIENT.has(response.status)) throw err;
        lastError = err;
      } else {
        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        if (!content) throw new Error('DeepSeek returned an empty response');
        return parseJsonObject(content);
      }
    } catch (err) {
      lastError = err;
      if (err.status && !TRANSIENT.has(err.status)) throw err;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700));
  }
  throw lastError || new Error('DeepSeek unavailable');
}

/**
 * Provider-agnostic sequence generation. Auto = DeepSeek first, Gemini second,
 * deterministic template last.
 */
export async function generateFullSequenceWithAi({
  settings = {},
  company,
  contact,
  customPrompt = null,
  systemInstructions = '',
  emailTemplate = '',
  senderName = 'Co-Ventech Team',
  priorHistorySummary = '',
  promptConfig = null,
}) {
  const mode = String(settings.ai_provider || 'auto').toLowerCase();
  const deepseekKey = settings.deepseek_api_key || '';
  const geminiKey = settings.gemini_api_key || '';
  const deepseekModel = settings.ai_deepseek_model || 'deepseek-flash';
  const geminiModel = settings.ai_gemini_model || 'gemini-flash-lite-latest';
  const config = promptConfig || buildAiPromptConfig(settings);
  const fallback = buildDeterministicFallbackSequence({
    company,
    contact,
    customPrompt,
    emailTemplate,
    senderName,
    promptConfig: config,
    calendlyLink: config.calendlyLink,
  });

  const prompt = buildSequencePrompt({
    company,
    contact,
    customPrompt,
    systemInstructions,
    emailTemplate,
    senderName,
    priorHistorySummary,
    promptConfig: config,
  });

  const attempts = [];
  if (mode !== 'gemini' && deepseekKey) {
    try {
      const parsed = await callDeepSeek({ apiKey: deepseekKey, model: deepseekModel, prompt });
      return { source: 'deepseek_api', steps: enforceSequence(parsed, fallback, senderName) };
    } catch (err) {
      attempts.push(`DeepSeek: ${err.message}`);
    }
  }

  if (mode !== 'deepseek' && geminiKey) {
    try {
      const gemini = await generateFullSequenceWithGemini({
        apiKey: geminiKey,
        model: geminiModel,
        company,
        contact,
        customPrompt,
        systemInstructions,
        emailTemplate,
        senderName,
        priorHistorySummary,
        promptConfig: config,
      });
      if (gemini?.source === 'gemini_api') {
        return {
          source: 'gemini_api',
          steps: enforceSequence({ steps: gemini.steps }, fallback, senderName),
          warning: attempts.length ? attempts.join(' | ') : undefined,
        };
      }
      attempts.push(`Gemini: ${gemini?.warning || gemini?.fallback_reason || 'unavailable'}`);
    } catch (err) {
      attempts.push(`Gemini: ${err.message}`);
    }
  }

  return {
    ...fallback,
    source: 'deterministic_fallback',
    fallback_reason: attempts.join(' | ') || 'no_ai_provider_configured',
  };
}

/** Extract DOCX rows with the same provider order as drafting. */
export async function extractLeadsWithAi({ settings = {}, text = '' }) {
  const mode = String(settings.ai_provider || 'auto').toLowerCase();
  const deepseekKey = settings.deepseek_api_key || '';
  const geminiKey = settings.gemini_api_key || '';

  if (mode !== 'gemini' && deepseekKey) {
    try {
      const parsed = await callDeepSeek({
        apiKey: deepseekKey,
        model: settings.ai_deepseek_model || 'deepseek-flash',
        prompt: `Extract all B2B lead records from this document text into JSON {"rows":[...]}. Preserve company phone separately from personal/direct mobile phones.\n\nDOCUMENT TEXT:\n${String(text).slice(0, 24000)}`,
        timeoutMs: 45000,
      });
      return { source: 'deepseek_api', rows: Array.isArray(parsed.rows) ? parsed.rows : [] };
    } catch {
      // fall through to Gemini / deterministic parser
    }
  }

  if (mode !== 'deepseek' && geminiKey) {
    try {
      const { extractLeadsFromDocxText } = await import('./gemini.js');
      return await extractLeadsFromDocxText({
        apiKey: geminiKey,
        model: settings.ai_gemini_model || 'gemini-flash-lite-latest',
        text,
      });
    } catch {
      // fall through to deterministic parser
    }
  }

  const { extractLeadsFromDocxText } = await import('./gemini.js');
  return extractLeadsFromDocxText({ apiKey: '', text });
}

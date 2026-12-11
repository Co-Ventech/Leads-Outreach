import { getAppSettings } from '../db/client.js';

async function checkWithTiming(fn) {
  const start = Date.now();
  try {
    const result = await fn();
    return { ...result, latency_ms: Date.now() - start };
  } catch (err) {
    return {
      status: 'ERROR',
      ok: false,
      detail: err?.message || 'Connection check failed',
      latency_ms: Date.now() - start,
    };
  }
}

export async function probeIntegrationsHealth(db, env = {}) {
  const settings = await getAppSettings(db, env);

  const geminiPromise = checkWithTiming(async () => {
    const deepseekKey = settings.deepseek_api_key || env.DEEPSEEK_API_KEY || '';
    const geminiKey = settings.gemini_api_key || env.GEMINI_API_KEY || '';
    const provider = String(settings.ai_provider || 'auto').toLowerCase();
    const useDeepSeek = provider !== 'gemini' && deepseekKey;

    if (useDeepSeek) {
      const model = settings.ai_deepseek_model || 'deepseek-flash';
      const res = await fetch('https://api.deepseek.com/models', {
        headers: { Authorization: `Bearer ${deepseekKey}` },
      });
      if (!res.ok) {
        return {
          status: 'ERROR',
          ok: false,
          detail: `DeepSeek HTTP ${res.status}`,
          meta: { provider: 'deepseek', model },
        };
      }
      return {
        status: 'CONNECTED',
        ok: true,
        detail: `DeepSeek connected (${model})`,
        meta: { provider: 'deepseek', model },
      };
    }

    const model = settings.ai_gemini_model || env.DEFAULT_GEMINI_MODEL || 'gemini-flash-lite-latest';
    if (!geminiKey) {
      return {
        status: 'NOT_CONFIGURED',
        ok: false,
        detail: 'No DEEPSEEK_API_KEY or GEMINI_API_KEY is set (using deterministic fallback).',
        meta: { provider: 'none', model },
      };
    }
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}?key=${encodeURIComponent(
        geminiKey
      )}`
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        status: 'ERROR',
        ok: false,
        detail: `Gemini HTTP ${res.status}${txt ? `: ${txt.slice(0, 120)}` : ''}`,
        meta: { provider: 'gemini', model },
      };
    }
    const data = await res.json().catch(() => ({}));
    return {
      status: 'CONNECTED',
      ok: true,
      detail: `Verified model ${data.displayName || model}`,
      meta: { provider: 'gemini', model },
    };
  });

  const gmailPromise = checkWithTiming(async () => {
    const smtpHost = settings.smtp_host || env.SMTP_HOST || '';
    const smtpUser = settings.smtp_user || env.SMTP_USER || '';
    const smtpPass = settings.smtp_pass || env.SMTP_PASS || '';
    const imapHost = settings.imap_host || env.IMAP_HOST || '';
    const imapUser = settings.imap_user || env.IMAP_USER || '';
    const imapPass = settings.imap_pass || env.IMAP_PASS || '';

    const smtpConfigured = Boolean(smtpHost && smtpHost !== 'smtp.example.com' && smtpUser && smtpPass);
    const imapConfigured = Boolean(imapHost && imapHost !== 'imap.example.com' && imapUser && imapPass);

    if (!smtpConfigured && !imapConfigured) {
      return {
        status: 'NOT_CONFIGURED',
        ok: false,
        detail: 'SMTP and IMAP credentials are not configured.',
        meta: { smtpHost, imapHost },
      };
    }

    if (smtpHost.includes('gmail.com') || imapHost.includes('gmail.com')) {
      const probe = await fetch('https://mail.google.com', { method: 'HEAD' }).catch(() => null);
      if (!probe) {
        return {
          status: 'ERROR',
          ok: false,
          detail: 'Network unreachable to mail.google.com',
          meta: { smtpHost, smtpUser, imapHost, imapUser },
        };
      }
    }

    return {
      status: smtpConfigured && imapConfigured ? 'CONNECTED' : 'PARTIAL',
      ok: smtpConfigured && imapConfigured,
      detail: `SMTP (${smtpConfigured ? smtpUser : 'unconfigured'}) · IMAP (${imapConfigured ? imapUser : 'unconfigured'})`,
      meta: { smtpHost, smtpPort: settings.smtp_port, imapHost, imapPort: settings.imap_port },
    };
  });

  const twilioPromise = checkWithTiming(async () => {
    return {
      status: 'NOT_CONFIGURED',
      ok: false,
      detail: 'SMS sending integration (Twilio) is not configured.',
      meta: { mode: 'manual wa.me copy' },
    };
  });

  const linkedinPromise = checkWithTiming(async () => {
    return {
      status: 'NOT_CONFIGURED',
      ok: false,
      detail: 'LinkedIn message-sending integration is not configured.',
      meta: { mode: 'manual profile copy' },
    };
  });

  const [gemini, gmail, twilio, linkedin] = await Promise.all([
    geminiPromise,
    gmailPromise,
    twilioPromise,
    linkedinPromise,
  ]);

  return {
    checked_at: new Date().toISOString(),
    services: { gemini, gmail, twilio, linkedin },
  };
}

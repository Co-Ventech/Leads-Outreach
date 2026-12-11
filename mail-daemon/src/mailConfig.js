const DEFAULT_FROM_NAME = 'Co-Ventech Outreach';
const DEFAULT_FROM_EMAIL = 'outreach@coventech.example';

function asBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fallback;
}

function asPositiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function asPort(value, fallback) {
  return String(value || fallback);
}

export function configFromEnv(env = process.env) {
  const minDelayMs = asPositiveNumber(env.MIN_SEND_DELAY_MS, 60_000);
  const maxDelayMs = Math.max(minDelayMs, asPositiveNumber(env.MAX_SEND_DELAY_MS, 120_000));
  const smtp = {
    host: env.SMTP_HOST || '',
    port: asPort(env.SMTP_PORT, '587'),
    secure: asBool(env.SMTP_SECURE, false),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    fromName: env.SMTP_FROM_NAME || DEFAULT_FROM_NAME,
    fromEmail: env.SMTP_FROM_EMAIL || DEFAULT_FROM_EMAIL,
  };
  const imap = {
    host: env.IMAP_HOST || '',
    port: asPort(env.IMAP_PORT, '993'),
    secure: asBool(env.IMAP_SECURE, true),
    user: env.IMAP_USER || '',
    pass: env.IMAP_PASS || '',
  };
  return {
    smtp,
    imap,
    minDelayMs,
    maxDelayMs,
    dailyCap: asPositiveNumber(env.DAILY_SEND_CAP, 40),
    accounts: [
      {
        id: 'gmail',
        provider: 'SMTP',
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName,
        dailyCap: 15,
        verifyRequested: false,
        smtp,
        imap,
      },
      {
        id: 'hostinger',
        provider: 'HOSTINGER_API',
        fromEmail: env.HOSTINGER_FROM_EMAIL || 'brendon.cadell@co-ventech.us',
        fromName: env.HOSTINGER_FROM_NAME || 'Brendon Cadell',
        dailyCap: 15,
        verifyRequested: false,
        hostinger: {
          token: env.HOSTINGER_MAIL_API_TOKEN || '',
          resourceId: env.HOSTINGER_MAILBOX_RESOURCE_ID || '',
        },
      },
    ],
  };
}

function isConfigured(remote, key) {
  if (remote?.configured && Object.prototype.hasOwnProperty.call(remote.configured, key)) {
    return Boolean(remote.configured[key]);
  }
  const value = remote?.[key];
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function pick(remote, key, fallbackValue) {
  return isConfigured(remote, key) ? remote[key] : fallbackValue;
}

/**
 * Merge the Worker's active mail config with the daemon's environment fallback.
 * A remote field is only used when the Worker marks it as configured, so default
 * placeholder values from an unconfigured Worker do not override the daemon .env.
 */
export function mergeMailConfig(remote = {}, fallback = configFromEnv()) {
  const remoteMinSeconds = Number(remote.min_delay_sec);
  const remoteMaxSeconds = Number(remote.max_delay_sec);
  const minDelayMs = isConfigured(remote, 'min_delay_sec') && Number.isFinite(remoteMinSeconds)
    ? Math.max(0, remoteMinSeconds * 1000)
    : fallback.minDelayMs;
  const maxDelayMs = isConfigured(remote, 'max_delay_sec') && Number.isFinite(remoteMaxSeconds)
    ? Math.max(minDelayMs, remoteMaxSeconds * 1000)
    : Math.max(minDelayMs, fallback.maxDelayMs);

  const smtp = {
    host: pick(remote, 'smtp_host', fallback.smtp.host),
    port: asPort(pick(remote, 'smtp_port', fallback.smtp.port), fallback.smtp.port),
    secure: asBool(pick(remote, 'smtp_secure', fallback.smtp.secure), fallback.smtp.secure),
    user: pick(remote, 'smtp_user', fallback.smtp.user),
    pass: pick(remote, 'smtp_pass', fallback.smtp.pass),
    fromName: pick(remote, 'from_name', fallback.smtp.fromName),
    fromEmail: pick(remote, 'from_email', fallback.smtp.fromEmail),
  };
  const imap = {
    host: pick(remote, 'imap_host', fallback.imap.host),
    port: asPort(pick(remote, 'imap_port', fallback.imap.port), fallback.imap.port),
    secure: asBool(pick(remote, 'imap_secure', fallback.imap.secure), fallback.imap.secure),
    user: pick(remote, 'imap_user', fallback.imap.user),
    pass: pick(remote, 'imap_pass', fallback.imap.pass),
  };

  const mapRemoteAccount = (account) => ({
    id: account.id,
    provider: account.provider,
    fromEmail: account.from_email,
    fromName: account.from_name,
    dailyCap: Number(account.daily_cap || 15),
    verifyRequested: Boolean(account.verify_requested),
    smtp:
      account.provider === 'SMTP'
        ? {
            host: account.smtp_host || smtp.host,
            port: asPort(account.smtp_port, smtp.port),
            secure: asBool(account.smtp_secure, smtp.secure),
            user: account.smtp_user || smtp.user,
            pass: account.smtp_pass || smtp.pass,
            fromName: account.from_name || smtp.fromName,
            fromEmail: account.from_email || smtp.fromEmail,
          }
        : null,
    imap:
      account.provider === 'SMTP'
        ? {
            host: account.imap_host || imap.host,
            port: asPort(account.imap_port, imap.port),
            secure: asBool(account.imap_secure, imap.secure),
            user: account.imap_user || imap.user,
            pass: account.imap_pass || imap.pass,
          }
        : null,
    hostinger:
      account.provider === 'HOSTINGER_API'
        ? {
            token: account.api_token || '',
            resourceId: account.mailbox_resource_id || '',
          }
        : null,
    gmail:
      account.provider === 'GMAIL_API'
        ? {
            clientId: account.gmail_client_id || '',
            clientSecret: account.gmail_client_secret || '',
            refreshToken: account.gmail_refresh_token || '',
          }
        : null,
  });

  const remoteAccounts = Array.isArray(remote.accounts) ? remote.accounts : [];
  const accounts = remoteAccounts.length
    ? remoteAccounts.map(mapRemoteAccount)
    : fallback.accounts;

  return {
    smtp,
    imap,
    accounts,
    accountsKey: JSON.stringify(accounts),
    minDelayMs,
    maxDelayMs,
    dailyCap: asPositiveNumber(pick(remote, 'daily_send_cap', fallback.dailyCap), fallback.dailyCap),
  };
}

export function isSmtpConfigured(config) {
  return Boolean(config?.smtp?.host && config?.smtp?.user && config?.smtp?.pass);
}

export function smtpConnectionKey(config) {
  return JSON.stringify([
    config.smtp.host,
    config.smtp.port,
    config.smtp.secure,
    config.smtp.user,
    config.smtp.pass,
  ]);
}

export function imapConnectionKey(config) {
  return JSON.stringify([
    config.imap.host,
    config.imap.port,
    config.imap.secure,
    config.imap.user,
    config.imap.pass,
  ]);
}

/**
 * Fetch active config from the Worker. Any network/auth failure falls back to
 * process.env so the daemon can always start and keep polling.
 */
export async function fetchMailConfig({
  workerApiUrl,
  internalKey,
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = 5_000,
}) {
  const fallback = configFromEnv(env);
  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined;
    const res = await fetchImpl(`${String(workerApiUrl).replace(/\/+$/, '')}/api/internal/mail-config`, {
      headers: { Authorization: `Bearer ${internalKey}` },
      signal,
    });
    if (!res.ok) {
      throw new Error(`mail-config request failed (${res.status})`);
    }
    const remote = await res.json();
    return { ...mergeMailConfig(remote, fallback), source: 'worker' };
  } catch (err) {
    return { ...fallback, source: 'env', configError: err.message };
  }
}

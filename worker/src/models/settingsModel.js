import { getAppSettings, setAppSettings } from '../db/client.js';

export function toSafeSettings(settings) {
  const { gemini_api_key, deepseek_api_key, smtp_pass, imap_pass, slack_bot_token, dry_run, ...rest } = settings;
  return {
    ...rest,
    dry_run: String(dry_run).toLowerCase() === 'true',
    deepseek_api_key_configured: Boolean(deepseek_api_key),
    gemini_api_key_configured: Boolean(gemini_api_key),
    smtp_pass_configured: Boolean(smtp_pass),
    smtp_pass: smtp_pass ? '••••••••' : '',
    imap_pass_configured: Boolean(imap_pass),
    imap_pass: imap_pass ? '••••••••' : '',
    slack_bot_token_configured: Boolean(slack_bot_token),
    slack_bot_token: slack_bot_token ? '••••••••' : '',
  };
}

export async function readSettings(db, env) {
  return getAppSettings(db, env);
}

export async function writeSettings(db, updates, env) {
  await setAppSettings(db, updates);
  return getAppSettings(db, env);
}

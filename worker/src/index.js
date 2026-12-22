import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createAuthRouter } from './routes/auth.js';
import { createSettingsRouter } from './routes/settings.js';
import { createCompaniesRouter, createContactsRouter } from './routes/companies.js';
import { createDraftsRouter } from './routes/drafts.js';
import { createIngestRouter } from './routes/ingest.js';
import { createInternalRouter } from './routes/internal.js';
import { createPixelRouter } from './routes/pixel.js';
import { createHealthRouter } from './routes/health.js';
import { createNotificationsRouter } from './routes/notifications.js';
import { createLsaRouter } from './routes/lsa.js';
import { createSenderAccountsRouter } from './routes/senderAccounts.js';
import { createExperimentsRouter } from './routes/experiments.js';
import { createSlackRouter } from './routes/slack.js';
import { prepareLsaBatch } from './services/lsaBatch.js';
import {
  deliverSlackNotification,
  requeuePendingSlackNotifications,
} from './services/slack.js';
import { timingSafeEqualString } from './utils/secureCompare.js';

const DEFAULT_CORS_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

function normalizeOrigin(value) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return String(value).replace(/\/+$/, '');
  }
}

export function createApp() {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: (requestOrigin, c) => {
        if (!requestOrigin) return requestOrigin;
        const allowed = new Set(DEFAULT_CORS_ORIGINS);
        const publicOrigin = normalizeOrigin(c.env.PUBLIC_WORKER_URL);
        if (publicOrigin) allowed.add(publicOrigin);
        for (const configuredOrigin of String(c.env.CORS_ORIGINS || '').split(',')) {
          const normalized = normalizeOrigin(configuredOrigin.trim());
          if (normalized) allowed.add(normalized);
        }
        return allowed.has(requestOrigin) ? requestOrigin : null;
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.route('/api/health', createHealthRouter());

  // Public unauthenticated endpoints: tracking pixel + login + internal daemon bridge (own Bearer auth)
  app.route('/api/pixel', createPixelRouter());
  app.route('/api/auth', createAuthRouter());
  app.route('/api/internal', createInternalRouter());

  // Admin session auth middleware for protected /api/* routes (if ADMIN_AUTH_REQUIRED is 'true')
  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    if (
      path.startsWith('/api/pixel') ||
      path.startsWith('/api/auth/login') ||
      path.startsWith('/api/auth/session') ||
      path.startsWith('/api/internal') ||
      path.startsWith('/api/health')
    ) {
      return next();
    }

    if (String(c.env.ADMIN_AUTH_REQUIRED || '').toLowerCase() === 'true') {
      const expectedToken = c.env.ADMIN_TOKEN || '';
      const auth = c.req.header('authorization') || '';
      if (!expectedToken || !timingSafeEqualString(auth, `Bearer ${expectedToken}`)) {
        return c.json({ error: 'Authentication required' }, 401);
      }
    }
    return next();
  });

  app.route('/api/settings', createSettingsRouter());
  app.route('/api/ingest', createIngestRouter());
  app.route('/api/companies', createCompaniesRouter());
  app.route('/api/contacts', createContactsRouter());
  app.route('/api/notifications', createNotificationsRouter());
  app.route('/api/slack', createSlackRouter());
  app.route('/api/lsa', createLsaRouter());
  app.route('/api/sender-accounts', createSenderAccountsRouter());
  app.route('/api/experiments', createExperimentsRouter());
  app.route('/api', createDraftsRouter());

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  async queue(batch, env) {
    if (batch.queue === 'coventech-notifications') {
      for (const msg of batch.messages) {
        const result = await deliverSlackNotification(env, msg.body?.notification_id).catch(
          (err) => ({ ok: false, retry: true, error: err.message })
        );
        if (result.retry) {
          const attempt = Number(result.attempts || msg.attempts || 1);
          msg.retry({ delaySeconds: Math.min(900, 30 * 2 ** Math.min(attempt, 5)) });
        } else {
          msg.ack();
        }
      }
      return;
    }
    // Queue retained for scheduled warm-up notifications.
    for (const msg of batch.messages) {
      msg.ack();
    }
  },
  async scheduled(event, env) {
    void event;
    await prepareLsaBatch(env.DB, env);
    try {
      await requeuePendingSlackNotifications(env);
    } catch (err) {
      console.error('[Slack] requeue sweep failed:', err.message);
    }
  },
};

import { Hono } from 'hono';
import { getHealthStatus, getIntegrationsHealth } from '../controllers/healthController.js';

export function createHealthRouter() {
  const app = new Hono();

  app.get('/', getHealthStatus);
  app.get('/integrations', getIntegrationsHealth);

  return app;
}

import { probeIntegrationsHealth } from '../models/healthModel.js';

export function getHealthStatus(c) {
  return c.json({ ok: true, service: 'coventech-worker', timestamp: new Date().toISOString() });
}

export async function getIntegrationsHealth(c) {
  const result = await probeIntegrationsHealth(c.env.DB, c.env);
  return c.json(result);
}

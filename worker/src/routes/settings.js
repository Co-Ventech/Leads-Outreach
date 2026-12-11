import { Hono } from 'hono';
import { getSettings, updateSettings } from '../controllers/settingsController.js';

export function createSettingsRouter() {
  const app = new Hono();
  app.get('/', getSettings);
  app.put('/', updateSettings);
  return app;
}

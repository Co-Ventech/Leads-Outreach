import { Hono } from 'hono';
import { login, session } from '../controllers/authController.js';

export function createAuthRouter() {
  const app = new Hono();
  app.post('/login', login);
  app.get('/session', session);
  return app;
}

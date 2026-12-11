import { Hono } from 'hono';
import {
  getNotifications,
  postMarkAllNotificationsRead,
  postMarkNotificationRead,
} from '../controllers/notificationsController.js';

export function createNotificationsRouter() {
  const app = new Hono();

  app.get('/', getNotifications);
  app.post('/read-all', postMarkAllNotificationsRead);
  app.post('/:id/read', postMarkNotificationRead);

  return app;
}

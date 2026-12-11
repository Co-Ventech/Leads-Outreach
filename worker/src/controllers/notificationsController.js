import {
  listReplyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../models/notificationsModel.js';

export async function getNotifications(c) {
  const unreadOnly = c.req.query('unread') === 'true';
  const limit = Number(c.req.query('limit') || 25);
  const data = await listReplyNotifications(c.env.DB, { unreadOnly, limit });
  return c.json(data);
}

export async function postMarkNotificationRead(c) {
  const id = c.req.param('id');
  const result = await markNotificationRead(c.env.DB, id);
  return c.json(result);
}

export async function postMarkAllNotificationsRead(c) {
  const result = await markAllNotificationsRead(c.env.DB);
  return c.json(result);
}

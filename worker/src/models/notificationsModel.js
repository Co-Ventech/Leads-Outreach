export async function listReplyNotifications(db, { unreadOnly = false, limit = 25 } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));

  const unreadCountRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM messages
       WHERE direction = 'INBOUND' AND read_at IS NULL`
    )
    .first();

  const whereUnread = unreadOnly ? 'AND m.read_at IS NULL' : '';
  const { results } = await db
    .prepare(
      `SELECT
        m.id,
        m.company_id,
        m.contact_id,
        m.cycle_number,
        m.channel,
        m.step,
        m.subject,
        m.body,
        m.replied_at,
        m.read_at,
        m.created_at,
        co.company_name,
        co.pipeline_stage,
        co.region_bucket,
        ct.full_name AS contact_name,
        ct.email AS contact_email,
        ct.persona_slot,
        ct.role_title AS contact_role
      FROM messages m
      JOIN companies co ON co.id = m.company_id
      JOIN contacts ct ON ct.id = m.contact_id
      WHERE m.direction = 'INBOUND' ${whereUnread}
      ORDER BY CASE WHEN m.read_at IS NULL THEN 0 ELSE 1 END ASC,
               COALESCE(m.replied_at, m.created_at) DESC
      LIMIT ?`
    )
    .bind(safeLimit)
    .all();

  return {
    unread_count: Number(unreadCountRow?.cnt || 0),
    notifications: (results || []).map((row) => ({
      ...row,
      is_read: Boolean(row.read_at),
      snippet: String(row.body || '').replace(/\s+/g, ' ').trim().slice(0, 140),
    })),
  };
}

export async function markNotificationRead(db, messageId) {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE messages SET read_at = COALESCE(read_at, ?)
       WHERE id = ? AND direction = 'INBOUND'`
    )
    .bind(now, messageId)
    .run();

  return { ok: true, id: messageId, read_at: now };
}

export async function markAllNotificationsRead(db) {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE messages SET read_at = ?
       WHERE direction = 'INBOUND' AND read_at IS NULL`
    )
    .bind(now)
    .run();

  return { ok: true, read_at: now };
}

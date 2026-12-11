import { Hono } from 'hono';
import { classifyPixelHit, TRANSPARENT_1X1_GIF } from '../utils/pixel.js';

export function createPixelRouter() {
  const app = new Hono();

  app.get('/:rawId', async (c) => {
    const rawId = c.req.param('rawId') || '';
    const messageId = rawId.replace(/\.gif$/i, '');

    if (messageId) {
      const msg = await c.env.DB.prepare('SELECT id, status, sent_at, open_count FROM messages WHERE id = ?')
        .bind(messageId)
        .first()
        .catch(() => null);

      if (msg) {
        // Tracking is only meaningful after a successful SMTP dispatch. Ignore
        // DRAFT/QUEUED/pre-send scanner hits entirely.
        const canTrack = Boolean(msg.sent_at) && ['SENT', 'OPENED'].includes(msg.status);
        if (canTrack) {
          const userAgent = c.req.header('user-agent') || '';
          const ipAddress =
            c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || '127.0.0.1';
          const now = new Date();
          const eventType = classifyPixelHit({
            userAgent,
            ipAddress,
            sentAt: msg.sent_at,
            now,
          });

          await c.env.DB.prepare(
            `INSERT INTO message_events (id, message_id, event_type, ip_address, user_agent, raw_payload, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              crypto.randomUUID(),
              msg.id,
              eventType,
              ipAddress,
              userAgent,
              JSON.stringify({ headers: { ua: userAgent, ip: ipAddress } }),
              now.toISOString()
            )
            .run();

          if (eventType === 'OPENED') {
            await c.env.DB.prepare(
              `UPDATE messages SET
                open_count = COALESCE(open_count, 0) + 1,
                last_opened_at = ?,
                status = 'OPENED'
              WHERE id = ? AND status IN ('SENT', 'OPENED') AND sent_at IS NOT NULL`
            )
              .bind(now.toISOString(), msg.id)
              .run();
          }
        }
      }
    }

    return new Response(TRANSPARENT_1X1_GIF, {
      status: 200,
      headers: {
        'Content-Type': 'image/gif',
        'Content-Length': String(TRANSPARENT_1X1_GIF.byteLength),
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      },
    });
  });

  return app;
}

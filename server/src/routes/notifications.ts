import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';
import { id, z } from '../validate.js';

export default async function notificationRoutes(app: FastifyInstance) {
  app.get('/api/notifications', async (req) => {
    const q = z.object({ unread: z.enum(['1', '0']).optional() }).parse(req.query);
    return query(
      `SELECT notif_id, kind, title, content, res_id, is_read, created_at FROM notification
       WHERE user_id = $1 AND (NOT $2 OR NOT is_read) ORDER BY created_at DESC, notif_id DESC LIMIT 50`,
      [req.user.user_id, q.unread === '1'],
    );
  });

  // 标记已读：给出 ids 只标这些，不给则全部标为已读
  app.post('/api/notifications/read', async (req) => {
    const body = z.object({ ids: z.array(id).max(200).optional() }).parse(req.body ?? {});
    const rows = await query(
      `UPDATE notification SET is_read = true
       WHERE user_id = $1 AND NOT is_read AND ($2::bigint[] IS NULL OR notif_id = ANY ($2))
       RETURNING notif_id`,
      [req.user.user_id, body.ids ?? null],
    );
    return { updated: rows.length };
  });
}

import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { id, idParam, isoTime, text, z } from '../validate.js';

export default async function waitlistRoutes(app: FastifyInstance) {
  app.post('/api/waitlist', async (req, reply) => {
    const body = z.object({ deviceId: id, start: isoTime, end: isoTime, purpose: text(1, 200) }).parse(req.body);
    const row = await queryOne<{ wait_id: number }>('SELECT sp_join_waitlist($1, $2, $3, $4, $5) AS wait_id', [
      req.user.user_id, body.deviceId, body.start, body.end, body.purpose,
    ]);
    const pos = await queryOne<{ p: number }>('SELECT fn_waitlist_position($1) AS p', [row!.wait_id]);
    reply.status(201);
    return { wait_id: row!.wait_id, position: pos?.p };
  });

  // 我的候补：排队中的给出当前排位，已到名额的给出对应预约号
  app.get('/api/waitlist/mine', async (req) => {
    return query(
      `SELECT w.wait_id, w.device_id, d.name AS device_name, l.name AS lab_name,
              lower(w.period) AS start_at, upper(w.period) AS end_at, w.purpose, w.status, w.created_at, w.closed_at,
              CASE WHEN w.status = 'waiting' THEN fn_waitlist_position(w.wait_id) END AS position,
              r.res_id AS offered_res_id, r.offer_expires_at, r.status AS res_status
       FROM waitlist_entry w
       JOIN device d ON d.device_id = w.device_id JOIN lab l ON l.lab_id = d.lab_id
       LEFT JOIN reservation r ON r.wait_id = w.wait_id
       WHERE w.user_id = $1
       ORDER BY (w.status IN ('waiting', 'offered')) DESC, w.created_at DESC
       LIMIT 100`,
      [req.user.user_id],
    );
  });

  app.post('/api/waitlist/:id/cancel', async (req) => {
    const { id: waitId } = idParam.parse(req.params);
    await query('SELECT sp_cancel_waitlist($1, $2)', [req.user.user_id, waitId]);
    return { ok: true };
  });
}

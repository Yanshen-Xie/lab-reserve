import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth.js';
import { query, queryOne } from '../db.js';
import { id, idParam, page, text, z } from '../validate.js';

const VIO_COLS = `v.vio_id, v.user_id, u.name AS user_name, u.account AS user_account, v.res_id, v.vio_type,
  t.name AS type_name, v.points, v.description, v.status, v.created_at, v.appeal_reason, v.appealed_at,
  v.handle_comment, v.handled_at, h.name AS handled_by_name, rb.name AS recorded_by_name,
  d.name AS device_name, lower(r.period) AS res_start, d.device_id,
  v.created_at + make_interval(days => fn_param_int('appeal_days')) AS appeal_deadline`;

const VIO_FROM = `violation v
  JOIN app_user u ON u.user_id = v.user_id
  JOIN violation_type t ON t.code = v.vio_type
  LEFT JOIN app_user h ON h.user_id = v.handled_by
  LEFT JOIN app_user rb ON rb.user_id = v.recorded_by
  LEFT JOIN reservation r ON r.res_id = v.res_id
  LEFT JOIN device d ON d.device_id = r.device_id
  LEFT JOIN lab l ON l.lab_id = d.lab_id`;

export default async function violationRoutes(app: FastifyInstance) {
  app.get('/api/violations/mine', async (req) => {
    const uid = req.user.user_id;
    const [items, credit, suspensions] = await Promise.all([
      query(`SELECT ${VIO_COLS} FROM ${VIO_FROM} WHERE v.user_id = $1 ORDER BY v.created_at DESC`, [uid]),
      queryOne('SELECT * FROM v_user_credit WHERE user_id = $1', [uid]),
      query(
        `SELECT susp_id, lower(period) AS start_at, upper(period) AS end_at, reason, lifted_at
         FROM user_suspension WHERE user_id = $1 ORDER BY lower(period) DESC`,
        [uid],
      ),
    ]);
    return { items, credit, suspensions };
  });

  app.post('/api/violations/:id/appeal', async (req) => {
    const { id: vioId } = idParam.parse(req.params);
    const body = z.object({ reason: text(5, 300) }).parse(req.body);
    await query('SELECT sp_appeal_violation($1, $2, $3)', [req.user.user_id, vioId, body.reason]);
    return { ok: true };
  });

  // ---- 管理端 ----
  // 设备管理员看到与自己实验室预约相关的记录；系统管理员看到全部
  app.get('/api/manage/violations', async (req) => {
    requireRole(req, 'lab_admin', 'sys_admin');
    const q = page
      .extend({ status: z.enum(['valid', 'appealing', 'revoked']).optional(), userId: id.optional() })
      .parse(req.query);
    const where = `($1::boolean OR l.manager_id = $2)
      AND ($3::vio_status IS NULL OR v.status = $3) AND ($4::int IS NULL OR v.user_id = $4)`;
    const params = [req.user.role === 'sys_admin', req.user.user_id, q.status ?? null, q.userId ?? null];
    const [items, total] = await Promise.all([
      query(`SELECT ${VIO_COLS} FROM ${VIO_FROM} WHERE ${where}
             ORDER BY (v.status = 'appealing') DESC, v.created_at DESC LIMIT $5 OFFSET $6`, [
        ...params, q.pageSize, (q.page - 1) * q.pageSize,
      ]),
      queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM ${VIO_FROM} WHERE ${where}`, params),
    ]);
    return { items, total: total?.n ?? 0 };
  });

  app.post('/api/manage/violations', async (req, reply) => {
    const body = z
      .object({
        userId: id,
        resId: id.optional().nullable(),
        type: z.string().max(16),
        points: z.number().int().min(1).max(20).optional().nullable(),
        description: text(1, 200),
      })
      .parse(req.body);
    const row = await queryOne<{ vio_id: number }>('SELECT sp_record_violation($1, $2, $3, $4, $5, $6) AS vio_id', [
      req.user.user_id, body.userId, body.resId ?? null, body.type, body.points ?? null, body.description,
    ]);
    reply.status(201);
    return { vio_id: row!.vio_id };
  });

  app.post('/api/manage/violations/:id/handle', async (req) => {
    const { id: vioId } = idParam.parse(req.params);
    const body = z.object({ accept: z.boolean(), comment: text(1, 200) }).parse(req.body);
    await query('SELECT sp_handle_appeal($1, $2, $3, $4)', [req.user.user_id, vioId, body.accept, body.comment]);
    return { ok: true };
  });
}

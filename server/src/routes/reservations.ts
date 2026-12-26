import type { FastifyInstance } from 'fastify';
import { canManageDevice, isAdmin, requireRole } from '../auth.js';
import { query, queryOne } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import { dateStr, id, idParam, isoTime, page, text, z } from '../validate.js';

const RES_STATUS = ['pending', 'offered', 'approved', 'in_use', 'completed', 'cancelled', 'rejected', 'no_show', 'expired', 'revoked'] as const;

const DETAIL_COLS = `res_id, device_id, device_name, asset_no, needs_approval, lab_id, lab_name, building, room,
  user_id, user_name, user_account, user_dept, start_at, end_at, purpose, status, wait_id, offer_expires_at,
  reviewer_name, review_comment, reviewed_at, cancel_reason, check_in_at, check_out_at, created_at, updated_at`;

export default async function reservationRoutes(app: FastifyInstance) {
  app.post('/api/reservations', async (req, reply) => {
    const body = z.object({ deviceId: id, start: isoTime, end: isoTime, purpose: text(1, 200) }).parse(req.body);
    const row = await queryOne<{ res_id: number }>('SELECT sp_create_reservation($1, $2, $3, $4, $5) AS res_id', [
      req.user.user_id, body.deviceId, body.start, body.end, body.purpose,
    ]);
    reply.status(201);
    return queryOne(`SELECT ${DETAIL_COLS} FROM v_reservation_detail WHERE res_id = $1`, [row!.res_id]);
  });

  // 我的预约：scope=upcoming 进行中与将来的，scope=history 已结束的
  app.get('/api/reservations/mine', async (req) => {
    const q = page
      .extend({ scope: z.enum(['upcoming', 'history', 'all']).default('all'), status: z.enum(RES_STATUS).optional() })
      .parse(req.query);
    const where = `user_id = $1
      AND ($2::res_status IS NULL OR status = $2)
      AND ($3 = 'all'
           OR ($3 = 'upcoming' AND status IN ('pending', 'offered', 'approved', 'in_use'))
           OR ($3 = 'history' AND status NOT IN ('pending', 'offered', 'approved', 'in_use')))`;
    const params = [req.user.user_id, q.status ?? null, q.scope];
    const order = q.scope === 'upcoming' ? 'start_at ASC' : 'start_at DESC';
    const [items, total] = await Promise.all([
      query(`SELECT ${DETAIL_COLS} FROM v_reservation_detail WHERE ${where} ORDER BY ${order} LIMIT $4 OFFSET $5`, [
        ...params, q.pageSize, (q.page - 1) * q.pageSize,
      ]),
      queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM v_reservation_detail WHERE ${where}`, params),
    ]);
    return { items, total: total?.n ?? 0 };
  });

  // 预约详情与状态流转日志：本人、该设备的管理员可见
  app.get('/api/reservations/:id', async (req) => {
    const { id: resId } = idParam.parse(req.params);
    const r = await queryOne(`SELECT ${DETAIL_COLS} FROM v_reservation_detail WHERE res_id = $1`, [resId]);
    if (!r) throw notFound('预约不存在');
    const canAudit = isAdmin(req) && await canManageDevice(req, r.device_id);
    if (r.user_id !== req.user.user_id && !canAudit) throw notFound('预约不存在');
    const [logs, violations] = await Promise.all([
      // 顺延日志沿用释放时段的事务发起人。仅设备管理方可见该身份，候补人看到系统自动处理。
      query(
        `SELECT l.log_id, l.from_status, l.to_status, l.changed_at, l.note, u.name AS changed_by_name
         FROM reservation_log l LEFT JOIN app_user u ON u.user_id = l.changed_by
           AND ($2::boolean OR (l.to_status <> 'offered' AND (u.user_id = $3 OR u.role IN ('lab_admin', 'sys_admin'))))
         WHERE l.res_id = $1 ORDER BY l.changed_at, l.log_id`,
        [resId, canAudit, req.user.user_id],
      ),
      query(
        `SELECT v.vio_id, v.vio_type, t.name AS type_name, v.points, v.status, v.description
         FROM violation v JOIN violation_type t ON t.code = v.vio_type WHERE v.res_id = $1`,
        [resId],
      ),
    ]);
    return { ...r, logs, violations };
  });

  app.post('/api/reservations/:id/cancel', async (req) => {
    const { id: resId } = idParam.parse(req.params);
    const body = z.object({ reason: z.string().trim().max(200).optional() }).parse(req.body ?? {});
    await query('SELECT sp_cancel_reservation($1, $2, $3)', [req.user.user_id, resId, body.reason || null]);
    return { ok: true };
  });

  app.post('/api/reservations/:id/check-in', async (req) => {
    const { id: resId } = idParam.parse(req.params);
    await query('SELECT sp_check_in($1, $2)', [req.user.user_id, resId]);
    return { ok: true };
  });

  app.post('/api/reservations/:id/check-out', async (req) => {
    const { id: resId } = idParam.parse(req.params);
    await query('SELECT sp_check_out($1, $2)', [req.user.user_id, resId]);
    const v = await query(
      `SELECT t.name, v.points FROM violation v JOIN violation_type t ON t.code = v.vio_type
       WHERE v.res_id = $1 AND v.vio_type = 'OVERTIME'`,
      [resId],
    );
    return { ok: true, violations: v };
  });

  app.post('/api/reservations/:id/accept-offer', async (req) => {
    const { id: resId } = idParam.parse(req.params);
    const row = await queryOne<{ status: string }>('SELECT sp_accept_offer($1, $2) AS status', [req.user.user_id, resId]);
    return { status: row?.status };
  });

  // ---- 管理端：只返回自己负责的实验室的预约（系统管理员看全部）----
  app.get('/api/manage/reservations', async (req) => {
    requireRole(req, 'lab_admin', 'sys_admin');
    const q = page
      .extend({
        status: z.enum(RES_STATUS).optional(),
        deviceId: id.optional(),
        from: dateStr.optional(),
        to: dateStr.optional(),
        q: z.string().trim().max(40).optional(),
      })
      .parse(req.query);
    const where = `($1::boolean OR manager_id = $2)
      AND ($3::res_status IS NULL OR status = $3)
      AND ($4::int IS NULL OR device_id = $4)
      AND ($5::date IS NULL OR start_at >= $5::date::timestamp AT TIME ZONE fn_tz())
      AND ($6::date IS NULL OR start_at < ($6::date + 1)::timestamp AT TIME ZONE fn_tz())
      AND ($7::text IS NULL OR user_name LIKE $7 OR user_account LIKE $7 OR device_name LIKE $7)`;
    const params = [
      req.user.role === 'sys_admin', req.user.user_id, q.status ?? null, q.deviceId ?? null, q.from ?? null, q.to ?? null,
      q.q ? `%${q.q.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null,
    ];
    const order = q.status === 'pending' ? 'start_at ASC' : 'start_at DESC';
    const [items, total] = await Promise.all([
      query(
        `SELECT ${DETAIL_COLS}, user_role,
                (SELECT recent_points FROM v_user_credit c WHERE c.user_id = d.user_id) AS user_points
         FROM v_reservation_detail d WHERE ${where} ORDER BY ${order} LIMIT $8 OFFSET $9`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize],
      ),
      queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM v_reservation_detail WHERE ${where}`, params),
    ]);
    return { items, total: total?.n ?? 0 };
  });

  app.post('/api/manage/reservations/:id/review', async (req) => {
    if (!isAdmin(req)) throw forbidden();
    const { id: resId } = idParam.parse(req.params);
    const body = z.object({ approve: z.boolean(), comment: z.string().trim().max(200).optional() }).parse(req.body);
    await query('SELECT sp_review_reservation($1, $2, $3, $4)', [req.user.user_id, resId, body.approve, body.comment || null]);
    return { ok: true };
  });
}

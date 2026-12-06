import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth.js';
import { query, queryOne } from '../db.js';
import { id, idParam, page, text, z } from '../validate.js';

export default async function certRoutes(app: FastifyInstance) {
  // 我的资质：持有的证书 + 申请记录
  app.get('/api/certs/mine', async (req) => {
    const uid = req.user.user_id;
    const [certs, applications] = await Promise.all([
      query('SELECT * FROM v_user_cert WHERE user_id = $1 ORDER BY cert_type_id', [uid]),
      query(
        `SELECT a.app_id, a.cert_type_id, c.name AS cert_name, a.target_level, a.training_hours, a.exam_score,
                a.statement, a.status, a.review_comment, a.created_at, a.reviewed_at, u.name AS reviewer_name
         FROM cert_application a JOIN cert_type c ON c.cert_type_id = a.cert_type_id
         LEFT JOIN app_user u ON u.user_id = a.reviewer_id
         WHERE a.user_id = $1 ORDER BY a.created_at DESC`,
        [uid],
      ),
    ]);
    return { certs, applications };
  });

  app.post('/api/cert-applications', async (req, reply) => {
    const body = z
      .object({
        certTypeId: id,
        targetLevel: z.number().int().min(1).max(5),
        trainingHours: z.number().min(0).max(999),
        examScore: z.number().min(0).max(100),
        statement: text(10, 500),
      })
      .parse(req.body);
    const row = await queryOne<{ app_id: number }>('SELECT sp_apply_cert($1, $2, $3, $4, $5, $6) AS app_id', [
      req.user.user_id, body.certTypeId, body.targetLevel, body.trainingHours, body.examScore, body.statement,
    ]);
    reply.status(201);
    return { app_id: row!.app_id };
  });

  app.post('/api/cert-applications/:id/withdraw', async (req) => {
    const { id: appId } = idParam.parse(req.params);
    await query('SELECT sp_withdraw_cert_app($1, $2)', [req.user.user_id, appId]);
    return { ok: true };
  });

  // ---- 管理端 ----
  app.get('/api/manage/cert-applications', async (req) => {
    requireRole(req, 'lab_admin', 'sys_admin');
    const q = page.extend({ status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional() }).parse(req.query);
    const params = [q.status ?? null];
    const [items, total] = await Promise.all([
      query(
        `SELECT a.app_id, a.user_id, u.name AS user_name, u.account AS user_account, d.name AS dept_name,
                a.cert_type_id, c.name AS cert_name, c.max_level, a.target_level, a.training_hours, a.exam_score,
                a.statement, a.status, a.review_comment, a.created_at, a.reviewed_at, rv.name AS reviewer_name,
                fn_cert_level(a.user_id, a.cert_type_id, fn_now()) AS current_level
         FROM cert_application a
         JOIN app_user u ON u.user_id = a.user_id JOIN department d ON d.dept_id = u.dept_id
         JOIN cert_type c ON c.cert_type_id = a.cert_type_id
         LEFT JOIN app_user rv ON rv.user_id = a.reviewer_id
         WHERE ($1::app_status IS NULL OR a.status = $1)
         ORDER BY (a.status = 'pending') DESC, a.created_at DESC LIMIT $2 OFFSET $3`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize],
      ),
      queryOne<{ n: number }>(
        'SELECT count(*)::int AS n FROM cert_application WHERE ($1::app_status IS NULL OR status = $1)',
        params,
      ),
    ]);
    return { items, total: total?.n ?? 0 };
  });

  app.post('/api/manage/cert-applications/:id/review', async (req) => {
    const { id: appId } = idParam.parse(req.params);
    const body = z.object({ approve: z.boolean(), comment: z.string().trim().max(200).optional() }).parse(req.body);
    await query('SELECT sp_review_cert_app($1, $2, $3, $4)', [req.user.user_id, appId, body.approve, body.comment || null]);
    return { ok: true };
  });

  // 管理员按姓名或学号查用户（查看持证、吊销用），附带信用状况
  app.get('/api/manage/users', async (req) => {
    requireRole(req, 'lab_admin', 'sys_admin');
    const q = z.object({ q: z.string().trim().min(1).max(40) }).parse(req.query);
    return query(
      `SELECT u.user_id, u.account, u.name, u.role, d.name AS dept_name, c.recent_points, c.credit_state
       FROM app_user u JOIN department d ON d.dept_id = u.dept_id JOIN v_user_credit c ON c.user_id = u.user_id
       WHERE u.account LIKE $1 OR u.name LIKE $1 ORDER BY u.account LIMIT 30`,
      [`%${q.q.replace(/[\\%_]/g, (ch) => '\\' + ch)}%`],
    );
  });

  // 某用户的持证情况（管理员查看、吊销用）
  app.get('/api/manage/users/:id/certs', async (req) => {
    requireRole(req, 'lab_admin', 'sys_admin');
    const { id: userId } = idParam.parse(req.params);
    return query('SELECT * FROM v_user_cert WHERE user_id = $1 ORDER BY cert_type_id', [userId]);
  });

  app.post('/api/manage/users/:id/certs/:certTypeId/revoke', async (req) => {
    const p = z.object({ id, certTypeId: id }).parse(req.params);
    const body = z.object({ reason: text(1, 200) }).parse(req.body);
    const row = await queryOne<{ n: number }>('SELECT sp_revoke_cert($1, $2, $3, $4) AS n', [
      req.user.user_id, p.id, p.certTypeId, body.reason,
    ]);
    return { revoked: row?.n ?? 0 };
  });
}

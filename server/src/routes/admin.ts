import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth.js';
import { query, queryOne, tx } from '../db.js';
import { ApiError, badRequest, notFound } from '../errors.js';
import { id, idParam, text, z } from '../validate.js';

const role = z.enum(['student', 'teacher', 'lab_admin', 'sys_admin']);

/** 系统管理员专用：用户、暂停、系统参数、实验室负责人、手工执行定时任务 */
export default async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async (req) => {
    if (req.url.startsWith('/api/admin/')) requireRole(req, 'sys_admin');
  });

  app.get('/api/admin/users', async (req) => {
    const q = z
      .object({ q: z.string().trim().max(40).optional(), role: role.optional(), deptId: id.optional() })
      .parse(req.query);
    return query(
      `SELECT u.user_id, u.account, u.name, u.role, u.dept_id, d.name AS dept_name, u.email, u.phone, u.is_active,
              u.created_at, c.recent_points, c.credit_state, c.suspended_until, c.susp_id,
              (SELECT count(*)::int FROM reservation r WHERE r.user_id = u.user_id) AS res_count
       FROM app_user u JOIN department d ON d.dept_id = u.dept_id JOIN v_user_credit c ON c.user_id = u.user_id
       WHERE ($1::text IS NULL OR u.account LIKE $1 OR u.name LIKE $1)
         AND ($2::user_role IS NULL OR u.role = $2) AND ($3::int IS NULL OR u.dept_id = $3)
       ORDER BY u.role DESC, u.account`,
      [q.q ? `%${q.q.replace(/[\\%_]/g, (ch) => '\\' + ch)}%` : null, q.role ?? null, q.deptId ?? null],
    );
  });

  const userBody = z.object({
    account: z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/, '3–20 位字母、数字或下划线'),
    name: text(1, 32),
    role,
    deptId: id,
    email: z.string().trim().email().max(64).optional().nullable().or(z.literal('')),
    phone: z.string().trim().regex(/^[0-9+\-]{6,20}$/).optional().nullable().or(z.literal('')),
  });

  app.post('/api/admin/users', async (req, reply) => {
    const body = userBody.extend({ password: z.string().min(6).max(64) }).parse(req.body);
    const row = await queryOne(
      `INSERT INTO app_user (account, name, role, dept_id, email, phone, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6, crypt($7, gen_salt('bf', 8))) RETURNING user_id`,
      [body.account, body.name, body.role, body.deptId, body.email || null, body.phone || null, body.password],
    );
    reply.status(201);
    return row;
  });

  app.put('/api/admin/users/:id', async (req) => {
    const { id: userId } = idParam.parse(req.params);
    const body = userBody.omit({ account: true }).extend({ isActive: z.boolean() }).parse(req.body);
    if (userId === req.user.user_id && (!body.isActive || body.role !== 'sys_admin')) {
      throw badRequest('不能停用自己或取消自己的系统管理员身份');
    }
    const rows = await query(
      `UPDATE app_user SET name = $2, role = $3, dept_id = $4, email = $5, phone = $6, is_active = $7
       WHERE user_id = $1 RETURNING user_id`,
      [userId, body.name, body.role, body.deptId, body.email || null, body.phone || null, body.isActive],
    );
    if (rows.length === 0) throw notFound('用户不存在');
    return { ok: true };
  });

  app.post('/api/admin/users/:id/reset-password', async (req) => {
    const { id: userId } = idParam.parse(req.params);
    const body = z.object({ password: z.string().min(6).max(64) }).parse(req.body);
    const rows = await query(
      `UPDATE app_user SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE user_id = $1 RETURNING user_id`,
      [userId, body.password],
    );
    if (rows.length === 0) throw notFound('用户不存在');
    return { ok: true };
  });

  app.get('/api/admin/suspensions', async () => {
    return query(
      `SELECT s.susp_id, s.user_id, u.name AS user_name, u.account, lower(s.period) AS start_at, upper(s.period) AS end_at,
              s.reason, s.lifted_at, lu.name AS lifted_by_name,
              (s.lifted_at IS NULL AND s.period @> fn_now()) AS active
       FROM user_suspension s JOIN app_user u ON u.user_id = s.user_id LEFT JOIN app_user lu ON lu.user_id = s.lifted_by
       ORDER BY (s.lifted_at IS NULL AND s.period @> fn_now()) DESC, lower(s.period) DESC`,
    );
  });

  app.post('/api/admin/suspensions/:id/lift', async (req) => {
    const { id: suspId } = idParam.parse(req.params);
    await query('SELECT sp_lift_suspension($1, $2)', [req.user.user_id, suspId]);
    return { ok: true };
  });

  app.get('/api/admin/params', async () => {
    return query('SELECT param_key, param_value, description FROM sys_param ORDER BY param_key');
  });

  app.put('/api/admin/params', async (req) => {
    const body = z.record(z.string().max(40), z.coerce.number().int().min(0).max(100000)).parse(req.body);
    await tx(async (c) => {
      for (const [key, value] of Object.entries(body)) {
        const r = await c.query('UPDATE sys_param SET param_value = $2 WHERE param_key = $1', [key, String(value)]);
        if (r.rowCount === 0) throw badRequest(`未知参数 ${key}`);
      }
    });
    return { ok: true };
  });

  app.put('/api/admin/labs/:id/manager', async (req) => {
    const { id: labId } = idParam.parse(req.params);
    const body = z.object({ managerId: id }).parse(req.body);
    const rows = await query('UPDATE lab SET manager_id = $2 WHERE lab_id = $1 RETURNING lab_id', [labId, body.managerId]);
    if (rows.length === 0) throw notFound('实验室不存在');
    return { ok: true };
  });

  app.post('/api/admin/jobs/run', async () => {
    const row = await queryOne<{ r: Record<string, number> }>('SELECT sp_run_jobs() AS r');
    await query('CALL sp_refresh_stats()');
    return row?.r;
  });
}

/** 基础数据维护（系统管理员）：院系、实验室、设备分类、操作证类型 */
export async function dictionaryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async (req) => {
    if (req.url.startsWith('/api/admin/')) requireRole(req, 'sys_admin');
  });

  const dept = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_]{2,16}$/, '2–16 位字母数字'), name: text(2, 64) });
  app.post('/api/admin/departments', async (req, reply) => {
    const b = dept.parse(req.body);
    reply.status(201);
    return queryOne('INSERT INTO department (code, name) VALUES ($1, $2) RETURNING dept_id', [b.code, b.name]);
  });
  app.put('/api/admin/departments/:id', async (req) => {
    const { id: deptId } = idParam.parse(req.params);
    const b = dept.parse(req.body);
    const rows = await query('UPDATE department SET code = $2, name = $3 WHERE dept_id = $1 RETURNING dept_id', [deptId, b.code, b.name]);
    if (!rows.length) throw notFound('院系不存在');
    return { ok: true };
  });

  const lab = z.object({ name: text(2, 64), building: text(1, 32), room: text(1, 16), deptId: id, managerId: id });
  app.post('/api/admin/labs', async (req, reply) => {
    const b = lab.parse(req.body);
    reply.status(201);
    return queryOne(
      'INSERT INTO lab (name, building, room, dept_id, manager_id) VALUES ($1, $2, $3, $4, $5) RETURNING lab_id',
      [b.name, b.building, b.room, b.deptId, b.managerId],
    );
  });
  app.put('/api/admin/labs/:id', async (req) => {
    const { id: labId } = idParam.parse(req.params);
    const b = lab.parse(req.body);
    const rows = await query(
      'UPDATE lab SET name = $2, building = $3, room = $4, dept_id = $5, manager_id = $6 WHERE lab_id = $1 RETURNING lab_id',
      [labId, b.name, b.building, b.room, b.deptId, b.managerId],
    );
    if (!rows.length) throw notFound('实验室不存在');
    return { ok: true };
  });

  const category = z.object({ name: text(2, 32), description: z.string().trim().max(200).optional().nullable() });
  app.post('/api/admin/categories', async (req, reply) => {
    const b = category.parse(req.body);
    reply.status(201);
    return queryOne('INSERT INTO device_category (name, description) VALUES ($1, $2) RETURNING category_id', [b.name, b.description || null]);
  });
  app.put('/api/admin/categories/:id', async (req) => {
    const { id: cid } = idParam.parse(req.params);
    const b = category.parse(req.body);
    const rows = await query('UPDATE device_category SET name = $2, description = $3 WHERE category_id = $1 RETURNING category_id',
      [cid, b.name, b.description || null]);
    if (!rows.length) throw notFound('分类不存在');
    return { ok: true };
  });

  const certType = z.object({
    code: z.string().trim().regex(/^[A-Z0-9_]{2,16}$/, '2–16 位大写字母数字'),
    name: text(2, 32),
    description: z.string().trim().max(200).optional().nullable(),
    maxLevel: z.number().int().min(1).max(5),
    validityMonths: z.number().int().min(1).max(120),
  });
  app.post('/api/admin/cert-types', async (req, reply) => {
    const b = certType.parse(req.body);
    reply.status(201);
    return queryOne(
      `INSERT INTO cert_type (code, name, description, max_level, validity_months) VALUES ($1, $2, $3, $4, $5) RETURNING cert_type_id`,
      [b.code, b.name, b.description || null, b.maxLevel, b.validityMonths],
    );
  });
  app.put('/api/admin/cert-types/:id', async (req) => {
    const { id: ctId } = idParam.parse(req.params);
    const b = certType.parse(req.body);
    // 降低最高等级前确认没有设备要求、持证或待审申请超过新的上限
    const over = await queryOne<{ n: number }>(
      `SELECT ((SELECT count(*) FROM device_requirement WHERE cert_type_id = $1 AND min_level > $2)
             + (SELECT count(*) FROM user_cert WHERE cert_type_id = $1 AND level > $2)
             + (SELECT count(*) FROM cert_application WHERE cert_type_id = $1 AND status = 'pending' AND target_level > $2))::int AS n`,
      [ctId, b.maxLevel],
    );
    if (over && over.n > 0) throw new ApiError(409, 'LEVEL_IN_USE', `已有 ${over.n} 条设备要求、持证或待审申请高于 ${b.maxLevel} 级，不能降低最高等级`);
    const rows = await query(
      `UPDATE cert_type SET code = $2, name = $3, description = $4, max_level = $5, validity_months = $6
       WHERE cert_type_id = $1 RETURNING cert_type_id`,
      [ctId, b.code, b.name, b.description || null, b.maxLevel, b.validityMonths],
    );
    if (!rows.length) throw notFound('操作证类型不存在');
    return { ok: true };
  });
}

import type { FastifyInstance } from 'fastify';
import { canManageDevice, canManageLab, isAdmin } from '../auth.js';
import { query, queryOne, tx } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import { dateStr, id, idParam, isoTime, text, z } from '../validate.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, '时间格式应为 HH:MM');

const deviceBody = z
  .object({
    assetNo: text(3, 20),
    name: text(2, 64),
    model: text(1, 64),
    manufacturer: text(1, 64),
    categoryId: id,
    labId: id,
    needsApproval: z.boolean(),
    slotStepMin: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    minSlotMin: z.number().int().min(15).max(720),
    maxSlotMin: z.number().int().min(15).max(720),
    maxAdvanceDays: z.number().int().min(1).max(90),
    purchaseValue: z.number().min(0).max(1e10),
    purchaseDate: dateStr,
    description: z.string().trim().max(1000).optional().nullable(),
    params: z
      .array(z.object({ name: text(1, 32), value: text(1, 128), unit: z.string().trim().max(16).optional().nullable() }))
      .max(30)
      .default([]),
    requirements: z.array(z.object({ certTypeId: id, minLevel: z.number().int().min(1).max(5) })).max(10).default([]),
    openHours: z
      .array(z.object({ weekday: z.number().int().min(1).max(7), openTime: hhmm, closeTime: hhmm }))
      .max(7)
      .default([]),
  })
  .refine((d) => d.minSlotMin <= d.maxSlotMin, { message: '最短时长不能大于最长时长', path: ['minSlotMin'] })
  .refine((d) => d.minSlotMin % d.slotStepMin === 0 && d.maxSlotMin % d.slotStepMin === 0, {
    message: '最短、最长时长必须是步长的整数倍',
    path: ['slotStepMin'],
  })
  .refine((d) => new Set(d.params.map((p) => p.name)).size === d.params.length, { message: '参数名不能重复', path: ['params'] })
  .refine((d) => new Set(d.requirements.map((r) => r.certTypeId)).size === d.requirements.length, {
    message: '同一类证只能要求一次',
    path: ['requirements'],
  })
  .refine((d) => new Set(d.openHours.map((h) => h.weekday)).size === d.openHours.length, {
    message: '每天只能设置一个开放时段',
    path: ['openHours'],
  })
  .refine((d) => d.openHours.every((h) => h.openTime < h.closeTime), { message: '开门时间必须早于关门时间', path: ['openHours'] });

type DeviceBody = z.infer<typeof deviceBody>;

function likePattern(q: string) {
  return '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

export default async function deviceRoutes(app: FastifyInstance) {
  // 设备库列表：关键字、分类、实验室、状态筛选；可只看"我有资质的"或"我管理的"
  app.get('/api/devices', async (req) => {
    const q = z
      .object({
        q: z.string().trim().max(50).optional(),
        categoryId: id.optional(),
        labId: id.optional(),
        status: z.enum(['available', 'maintenance', 'fault', 'retired']).optional(),
        qualified: z.enum(['1', '0']).optional(),
        managed: z.enum(['1', '0']).optional(),
      })
      .parse(req.query);
    // 资质判断和管理权限用集合连接一次算出，而不是对每台设备调用一次函数（规则与 fn_missing_certs、fn_can_manage_device 相同）
    return query(
      `WITH me AS (SELECT user_id, role FROM app_user WHERE user_id = $1),
            held AS (SELECT uc.cert_type_id, uc.level FROM user_cert uc
                     WHERE uc.user_id = $1 AND uc.status = 'valid' AND uc.issued_at <= fn_now() AND uc.expires_at > fn_now())
       SELECT * FROM (
         -- 列表只返回界面用到的列（简介、购置信息等在详情接口里取），响应体积约减少一半
         SELECT o.device_id, o.asset_no, o.name, o.model, o.manufacturer, o.status, o.needs_approval,
                o.slot_step_min, o.min_slot_min, o.max_slot_min, o.category_id, o.category_name,
                o.lab_id, o.lab_name, o.room, o.requirements, o.today_count, o.in_use_now,
                u.use_rate, u.n_total AS recent_count,
                NOT EXISTS (SELECT 1 FROM device_requirement r LEFT JOIN held h ON h.cert_type_id = r.cert_type_id
                            WHERE r.device_id = o.device_id AND COALESCE(h.level, 0) < r.min_level) AS qualified,
                (me.role = 'sys_admin' OR (me.role = 'lab_admin' AND o.manager_id = me.user_id)) AS can_manage
         FROM v_device_overview o CROSS JOIN me
         LEFT JOIN v_device_utilization_30d u ON u.device_id = o.device_id
         WHERE ($2::text IS NULL OR o.name ILIKE $2 OR o.model ILIKE $2 OR o.asset_no ILIKE $2)
           AND ($3::int IS NULL OR o.category_id = $3)
           AND ($4::int IS NULL OR o.lab_id = $4)
           AND (($5::device_status IS NULL AND o.status <> 'retired') OR o.status = $5)
       ) x
       WHERE (NOT $6 OR x.qualified) AND (NOT $7 OR x.can_manage)
       ORDER BY (x.status = 'available') DESC, x.device_id`,
      [
        req.user.user_id,
        q.q ? likePattern(q.q) : null,
        q.categoryId ?? null,
        q.labId ?? null,
        q.status ?? null,
        q.qualified === '1',
        q.managed === '1',
      ],
    );
  });

  // 设备详情：基本信息、参数、开放时间、资质要求（带当前用户的持证等级）、近期停机
  app.get('/api/devices/:id', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const uid = req.user.user_id;
    const device = await queryOne(
      `SELECT o.*, u.use_rate, u.used_min, u.open_min, u.n_total AS recent_count, u.no_show_rate,
              fn_can_manage_device($1, o.device_id) AS can_manage
       FROM v_device_overview o LEFT JOIN v_device_utilization_30d u ON u.device_id = o.device_id
       WHERE o.device_id = $2`,
      [uid, deviceId],
    );
    if (!device) throw notFound('设备不存在');
    const [params, openHours, requirements, downtimes] = await Promise.all([
      query('SELECT param_name, param_value, unit FROM device_param WHERE device_id = $1 ORDER BY sort_order, param_name', [deviceId]),
      query(
        `SELECT weekday, to_char(open_time, 'HH24:MI') AS open_time,
                CASE WHEN close_time = '24:00' THEN '24:00' ELSE to_char(close_time, 'HH24:MI') END AS close_time
         FROM device_open_hours WHERE device_id = $1 ORDER BY weekday`,
        [deviceId],
      ),
      query(
        `SELECT r.cert_type_id, c.name, c.code, r.min_level, fn_cert_level($1, r.cert_type_id, fn_now()) AS my_level
         FROM device_requirement r JOIN cert_type c ON c.cert_type_id = r.cert_type_id
         WHERE r.device_id = $2 ORDER BY r.cert_type_id`,
        [uid, deviceId],
      ),
      query(
        `SELECT downtime_id, lower(period) AS start_at, upper(period) AS end_at, reason
         FROM device_downtime WHERE device_id = $1 AND upper(period) > fn_now() ORDER BY lower(period)`,
        [deviceId],
      ),
    ]);
    const qualified = requirements.every((r) => r.my_level >= r.min_level);
    return { ...device, params, openHours, requirements, downtimes, qualified };
  });

  // 排期：某段日期内的占用情况。普通用户看不到他人的姓名和用途，只看到"已占用"
  app.get('/api/devices/:id/schedule', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const q = z.object({ from: dateStr, days: z.coerce.number().int().min(1).max(31).default(7) }).parse(req.query);
    const exists = await queryOne('SELECT 1 FROM device WHERE device_id = $1', [deviceId]);
    if (!exists) throw notFound('设备不存在');
    const manage = await canManageDevice(req, deviceId);
    const range = [q.from, q.days];
    const [items, downtimes, openHours] = await Promise.all([
      query(
        `WITH rng AS (
           SELECT tstzrange($2::date::timestamp AT TIME ZONE fn_tz(),
                            ($2::date + $3::int)::timestamp AT TIME ZONE fn_tz()) AS r)
         SELECT res.res_id, lower(res.period) AS start_at, upper(res.period) AS end_at, res.status,
                res.user_id = $4 AS mine,
                CASE WHEN res.user_id = $4 OR $5 THEN u.name END AS user_name,
                CASE WHEN res.user_id = $4 OR $5 THEN res.purpose END AS purpose,
                (SELECT count(*)::int FROM waitlist_entry w
                 WHERE w.device_id = res.device_id AND w.status = 'waiting' AND w.period && res.period) AS waiting
         FROM reservation res JOIN app_user u ON u.user_id = res.user_id, rng
         WHERE res.device_id = $1 AND res.period && rng.r
           AND res.status IN ('pending', 'offered', 'approved', 'in_use', 'completed')
         ORDER BY lower(res.period)`,
        [deviceId, ...range, req.user.user_id, manage],
      ),
      query(
        `SELECT downtime_id, lower(period) AS start_at, upper(period) AS end_at, reason
         FROM device_downtime
         WHERE device_id = $1
           AND period && tstzrange($2::date::timestamp AT TIME ZONE fn_tz(), ($2::date + $3::int)::timestamp AT TIME ZONE fn_tz())`,
        [deviceId, ...range],
      ),
      query(
        `SELECT weekday, to_char(open_time, 'HH24:MI') AS open_time,
                CASE WHEN close_time = '24:00' THEN '24:00' ELSE to_char(close_time, 'HH24:MI') END AS close_time
         FROM device_open_hours WHERE device_id = $1 ORDER BY weekday`,
        [deviceId],
      ),
    ]);
    return { items, downtimes, openHours };
  });

  app.get('/api/devices/:id/free-slots', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const { date } = z.object({ date: dateStr }).parse(req.query);
    return query(
      `SELECT lower(s) AS start_at, upper(s) AS end_at FROM fn_device_free_slots($1, $2::date) s ORDER BY 1`,
      [deviceId, date],
    );
  });

  app.get('/api/devices/:id/recommendations', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const { minutes } = z.object({ minutes: z.coerce.number().int().min(1).max(1440) }).parse(req.query);
    return query(
      'SELECT * FROM fn_recommend_slots($1, $2, $3) ORDER BY start_at',
      [req.user.user_id, deviceId, minutes],
    );
  });

  // ---- 管理功能 ----
  async function saveDevice(actor: number, body: DeviceBody, deviceId?: number) {
    return tx(async (c) => {
      await c.query('SELECT fn_lock_schedule(true)');
      await c.query('SELECT fn_set_actor($1)', [actor]);
      const values = [
        body.assetNo, body.name, body.model, body.manufacturer, body.categoryId, body.labId, body.needsApproval,
        body.slotStepMin, body.minSlotMin, body.maxSlotMin, body.maxAdvanceDays, body.purchaseValue, body.purchaseDate,
        body.description ?? null,
      ];
      let did = deviceId;
      if (did === undefined) {
        const r = await c.query(
          `INSERT INTO device (asset_no, name, model, manufacturer, category_id, lab_id, needs_approval, slot_step_min,
                               min_slot_min, max_slot_min, max_advance_days, purchase_value, purchase_date, description)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING device_id`,
          values,
        );
        did = r.rows[0].device_id as number;
      } else {
        await c.query(
          `UPDATE device SET asset_no = $1, name = $2, model = $3, manufacturer = $4, category_id = $5, lab_id = $6,
                  needs_approval = $7, slot_step_min = $8, min_slot_min = $9, max_slot_min = $10, max_advance_days = $11,
                  purchase_value = $12, purchase_date = $13, description = $14
           WHERE device_id = $15`,
          [...values, did],
        );
        await c.query('DELETE FROM device_param WHERE device_id = $1', [did]);
        await c.query('DELETE FROM device_requirement WHERE device_id = $1', [did]);
        await c.query('DELETE FROM device_open_hours WHERE device_id = $1', [did]);
      }
      for (const [i, p] of body.params.entries()) {
        await c.query('INSERT INTO device_param VALUES ($1, $2, $3, $4, $5)', [did, p.name, p.value, p.unit || null, i + 1]);
      }
      for (const r of body.requirements) {
        await c.query('INSERT INTO device_requirement VALUES ($1, $2, $3)', [did, r.certTypeId, r.minLevel]);
      }
      for (const h of body.openHours) {
        await c.query('INSERT INTO device_open_hours VALUES ($1, $2, $3, $4)', [did, h.weekday, h.openTime, h.closeTime]);
      }
      if (deviceId !== undefined) await c.query('SELECT sp_revalidate_device($1, $2)', [actor, did]);
      return did;
    });
  }

  app.post('/api/devices', async (req, reply) => {
    const body = deviceBody.parse(req.body);
    if (!(await canManageLab(req, body.labId))) throw forbidden('只能在自己负责的实验室添加设备');
    const deviceId = await saveDevice(req.user.user_id, body);
    reply.status(201);
    return { device_id: deviceId };
  });

  app.put('/api/devices/:id', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const body = deviceBody.parse(req.body);
    const exists = await queryOne('SELECT 1 FROM device WHERE device_id = $1', [deviceId]);
    if (!exists) throw notFound('设备不存在');
    if (!(await canManageDevice(req, deviceId))) throw forbidden('只能修改自己负责的实验室的设备');
    if (!(await canManageLab(req, body.labId))) throw forbidden('只能把设备转到自己负责的实验室');
    await saveDevice(req.user.user_id, body, deviceId);
    return { device_id: deviceId };
  });

  app.post('/api/devices/:id/status', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const body = z
      .object({ status: z.enum(['available', 'maintenance', 'fault', 'retired']), reason: text(1, 200) })
      .parse(req.body);
    const row = await queryOne<{ n: number }>('SELECT sp_set_device_status($1, $2, $3, $4) AS n', [
      req.user.user_id, deviceId, body.status, body.reason,
    ]);
    return { revoked: row?.n ?? 0 };
  });

  app.get('/api/devices/:id/status-log', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    if (!isAdmin(req)) throw forbidden();
    return query(
      `SELECT l.log_id, l.from_status, l.to_status, l.changed_at, l.reason, u.name AS changed_by_name
       FROM device_status_log l LEFT JOIN app_user u ON u.user_id = l.changed_by
       WHERE l.device_id = $1 ORDER BY l.changed_at DESC, l.log_id DESC`,
      [deviceId],
    );
  });

  app.post('/api/devices/:id/downtimes', async (req) => {
    const { id: deviceId } = idParam.parse(req.params);
    const body = z.object({ start: isoTime, end: isoTime, reason: text(1, 200) }).parse(req.body);
    const row = await queryOne<{ n: number }>('SELECT sp_add_downtime($1, $2, $3, $4, $5) AS n', [
      req.user.user_id, deviceId, body.start, body.end, body.reason,
    ]);
    return { revoked: row?.n ?? 0 };
  });

  app.delete('/api/downtimes/:id', async (req) => {
    const { id: downtimeId } = idParam.parse(req.params);
    await query('SELECT sp_remove_downtime($1, $2)', [req.user.user_id, downtimeId]);
    return { ok: true };
  });
}

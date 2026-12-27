import type { FastifyInstance } from 'fastify';
import { requireRole } from '../auth.js';
import { query, queryOne } from '../db.js';
import { z } from '../validate.js';

/** 统计报表（管理员）。按天汇总的数据来自物化视图 mv_device_daily_usage，定时刷新 */
export default async function statsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async (req) => {
    if (req.url.startsWith('/api/stats/')) requireRole(req, 'lab_admin', 'sys_admin');
  });

  app.get('/api/stats/overview', async (req) => {
    const uid = req.user.user_id;
    const all = req.user.role === 'sys_admin';
    return queryOne(
      `WITH my_dev AS (
         SELECT d.device_id FROM device d JOIN lab l ON l.lab_id = d.lab_id WHERE $2 OR l.manager_id = $1),
       today AS (
         SELECT tstzrange(date_trunc('day', fn_now() AT TIME ZONE fn_tz()) AT TIME ZONE fn_tz(),
                          (date_trunc('day', fn_now() AT TIME ZONE fn_tz()) + interval '1 day') AT TIME ZONE fn_tz()) AS r)
       SELECT
         (SELECT count(*) FROM device d JOIN my_dev USING (device_id) WHERE d.status = 'available')::int AS dev_available,
         (SELECT count(*) FROM device d JOIN my_dev USING (device_id) WHERE d.status IN ('maintenance', 'fault'))::int AS dev_down,
         (SELECT count(*) FROM reservation r JOIN my_dev USING (device_id), today
          WHERE r.period && today.r AND r.status IN ('approved', 'in_use', 'completed', 'no_show'))::int AS today_reservations,
         (SELECT count(*) FROM reservation r JOIN my_dev USING (device_id) WHERE r.status = 'in_use')::int AS in_use_now,
         (SELECT count(*) FROM reservation r JOIN my_dev USING (device_id) WHERE r.status = 'pending')::int AS pending_reviews,
         (SELECT count(*) FROM cert_application WHERE status = 'pending')::int AS pending_certs,
         (SELECT count(*) FROM violation v LEFT JOIN reservation r ON r.res_id = v.res_id
          WHERE v.status = 'appealing' AND ($2 OR r.device_id IN (SELECT device_id FROM my_dev)))::int AS appealing,
         (SELECT count(*) FROM user_suspension WHERE lifted_at IS NULL AND period @> fn_now())::int AS active_suspensions,
         (SELECT round(avg(use_rate), 1) FROM v_device_utilization_30d u JOIN my_dev USING (device_id)) AS avg_use_rate`,
      [uid, all],
    );
  });

  app.get('/api/stats/utilization', async (req) => {
    return query(
      `SELECT u.*, c.name AS category_name, l.name AS lab_name
       FROM v_device_utilization_30d u JOIN device_category c ON c.category_id = u.category_id
       JOIN lab l ON l.lab_id = u.lab_id
       WHERE $2 OR l.manager_id = $1 ORDER BY u.use_rate DESC NULLS LAST`,
      [req.user.user_id, req.user.role === 'sys_admin'],
    );
  });

  app.get('/api/stats/trend', async (req) => {
    const q = z.object({ days: z.coerce.number().int().min(7).max(90).default(30) }).parse(req.query);
    return query(
      `SELECT g::date AS day,
              COALESCE(sum(m.n_total), 0)::int AS n_total,
              COALESCE(sum(m.n_completed), 0)::int AS n_completed,
              COALESCE(sum(m.n_no_show), 0)::int AS n_no_show,
              COALESCE(sum(m.n_cancelled), 0)::int AS n_cancelled,
              round(COALESCE(sum(m.used_min), 0) / 60.0, 1) AS used_hours
       FROM generate_series((fn_now() AT TIME ZONE fn_tz())::date - $1::int + 1,
                            (fn_now() AT TIME ZONE fn_tz())::date, interval '1 day') g
       LEFT JOIN (SELECT m.* FROM mv_device_daily_usage m JOIN device d ON d.device_id = m.device_id
                  JOIN lab l ON l.lab_id = d.lab_id WHERE $3 OR l.manager_id = $2) m ON m.usage_date = g::date
       GROUP BY g ORDER BY g`,
      [q.days, req.user.user_id, req.user.role === 'sys_admin'],
    );
  });

  app.get('/api/stats/heatmap', async (req) => {
    if (req.user.role === 'sys_admin') {
      return query('SELECT weekday, hour, busy_hours FROM v_usage_heatmap ORDER BY 1, 2');
    }
    // 每个时段先按设备归属筛选，再按全校视图的粒度统计。
    return query(
      `SELECT extract(isodow FROM h AT TIME ZONE fn_tz())::int AS weekday,
              extract(hour FROM h AT TIME ZONE fn_tz())::int AS hour,
              count(*)::int AS busy_hours
       FROM reservation r JOIN device d ON d.device_id = r.device_id
       JOIN lab l ON l.lab_id = d.lab_id
       CROSS JOIN LATERAL generate_series(lower(r.period), upper(r.period) - interval '1 minute', interval '1 hour') h
       WHERE l.manager_id = $1 AND r.status IN ('approved', 'in_use', 'completed')
         AND lower(r.period) >= fn_now() - interval '90 days' AND lower(r.period) < fn_now()
       GROUP BY 1, 2 ORDER BY 1, 2`,
      [req.user.user_id],
    );
  });

  app.get('/api/stats/violations', async (req) =>
    query(
      `WITH visible AS (
         SELECT v.vio_id, v.vio_type, v.points
         FROM violation v LEFT JOIN reservation r ON r.res_id = v.res_id
         LEFT JOIN device d ON d.device_id = r.device_id LEFT JOIN lab l ON l.lab_id = d.lab_id
         WHERE ($2 OR l.manager_id = $1) AND v.status <> 'revoked'
           AND v.created_at > fn_now() - make_interval(days => fn_param_int('violation_window_days'))
       )
       SELECT t.code, t.name, count(v.vio_id)::int AS n, COALESCE(sum(v.points), 0)::int AS points
       FROM violation_type t LEFT JOIN visible v ON v.vio_type = t.code
       GROUP BY t.code, t.name ORDER BY n DESC, t.code`,
      [req.user.user_id, req.user.role === 'sys_admin'],
    ),
  );

  app.get('/api/stats/top-users', async (req) =>
    query(
      `SELECT u.user_id, u.name, u.account, d.name AS dept_name,
              round(sum(extract(epoch FROM r.check_out_at - r.check_in_at)) / 3600.0, 1) AS hours, count(*)::int AS n
       FROM reservation r JOIN app_user u ON u.user_id = r.user_id JOIN department d ON d.dept_id = u.dept_id
       JOIN device dev ON dev.device_id = r.device_id JOIN lab l ON l.lab_id = dev.lab_id
       WHERE ($2 OR l.manager_id = $1) AND r.status = 'completed'
         AND r.check_out_at > fn_now() - interval '30 days'
       GROUP BY u.user_id, u.name, u.account, d.name ORDER BY hours DESC, u.user_id LIMIT 10`,
      [req.user.user_id, req.user.role === 'sys_admin'],
    ),
  );
}

-- 管理范围按设备当前所属实验室确定。查询只返回各范围的汇总数，留给管理员与报表对照。
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH managers AS (
    SELECT user_id, account, role = 'sys_admin' AS campus
      FROM app_user WHERE role IN ('sys_admin','lab_admin') AND is_active
), assets AS (
    SELECT m.user_id AS manager, d.device_id, l.lab_id
      FROM managers m JOIN lab l ON m.campus OR l.manager_id = m.user_id
      JOIN device d USING (lab_id)
), events AS (
    SELECT a.manager, r.res_id, r.user_id, r.period, r.status, r.check_in_at, r.check_out_at
      FROM assets a JOIN reservation r USING (device_id)
), totals AS (
    SELECT manager, user_id, round(sum(extract(epoch FROM check_out_at - check_in_at)) / 3600, 1) AS hours
      FROM events
     WHERE status = 'completed' AND check_out_at > fn_now() - interval '30 days'
     GROUP BY manager, user_id
)
SELECT m.account,
       (SELECT count(DISTINCT a.lab_id) FROM assets a WHERE a.manager = m.user_id) AS labs,
       (SELECT count(*) FROM assets a WHERE a.manager = m.user_id) AS devices,
       (SELECT coalesce(sum(ceil(extract(epoch FROM upper(e.period) - lower(e.period)) / 3600)),0)
          FROM events e WHERE e.manager = m.user_id AND e.status IN ('approved','in_use','completed')
           AND lower(e.period) >= fn_now() - interval '90 days' AND lower(e.period) < fn_now()) AS heat_total,
       (SELECT count(*) FROM violation v WHERE v.status <> 'revoked'
           AND v.created_at > fn_now() - make_interval(days => fn_param_int('violation_window_days'))
           AND (m.campus OR EXISTS (SELECT 1 FROM events e WHERE e.manager = m.user_id AND e.res_id = v.res_id))) AS violations,
       ARRAY(SELECT t.hours FROM totals t WHERE t.manager = m.user_id ORDER BY t.hours DESC, t.user_id LIMIT 10) AS top_hours
  FROM managers m ORDER BY m.campus DESC, m.account;
ROLLBACK;

-- =====================================================================
-- 04_views.sql：视图与物化视图
-- =====================================================================

-- 设备总览：设备 + 分类 + 实验室 + 负责人 + 资质要求 + 今日占用情况（设备库列表页使用）
CREATE VIEW v_device_overview AS
SELECT d.device_id, d.asset_no, d.name, d.model, d.manufacturer, d.status, d.needs_approval,
       d.slot_step_min, d.min_slot_min, d.max_slot_min, d.max_advance_days,
       d.purchase_value, d.purchase_date, d.description,
       d.category_id, c.name AS category_name,
       d.lab_id, l.name AS lab_name, l.building, l.room, l.manager_id, m.name AS manager_name,
       COALESCE((SELECT json_agg(json_build_object('cert_type_id', r.cert_type_id, 'name', ct.name,
                                                   'min_level', r.min_level) ORDER BY ct.cert_type_id)
                 FROM device_requirement r JOIN cert_type ct ON ct.cert_type_id = r.cert_type_id
                 WHERE r.device_id = d.device_id), '[]'::json) AS requirements,
       (SELECT count(*) FROM reservation x
        WHERE x.device_id = d.device_id AND x.status IN ('pending', 'offered', 'approved', 'in_use')
          AND x.period && tstzrange(date_trunc('day', fn_now() AT TIME ZONE fn_tz()) AT TIME ZONE fn_tz(),
                                    (date_trunc('day', fn_now() AT TIME ZONE fn_tz()) + interval '1 day')
                                        AT TIME ZONE fn_tz()))::int AS today_count,
       EXISTS (SELECT 1 FROM reservation x
               WHERE x.device_id = d.device_id AND x.status = 'in_use') AS in_use_now
FROM device d
JOIN device_category c ON c.category_id = d.category_id
JOIN lab l ON l.lab_id = d.lab_id
JOIN app_user m ON m.user_id = l.manager_id;

-- 预约明细：列表页、审批页使用
CREATE VIEW v_reservation_detail AS
SELECT r.res_id, r.device_id, d.name AS device_name, d.asset_no, d.needs_approval,
       d.lab_id, l.name AS lab_name, l.building, l.room, l.manager_id,
       r.user_id, u.name AS user_name, u.account AS user_account, u.role AS user_role, dp.name AS user_dept,
       lower(r.period) AS start_at, upper(r.period) AS end_at, r.period,
       r.purpose, r.status, r.wait_id, r.offer_expires_at,
       r.reviewer_id, rv.name AS reviewer_name, r.review_comment, r.reviewed_at,
       r.cancel_reason, r.check_in_at, r.check_out_at, r.created_at, r.updated_at
FROM reservation r
JOIN device d ON d.device_id = r.device_id
JOIN lab l ON l.lab_id = d.lab_id
JOIN app_user u ON u.user_id = r.user_id
JOIN department dp ON dp.dept_id = u.dept_id
LEFT JOIN app_user rv ON rv.user_id = r.reviewer_id;

-- 用户信用：近期违规分、是否处于暂停期
CREATE VIEW v_user_credit AS
SELECT u.user_id, u.account, u.name, u.role, u.dept_id,
       COALESCE(p.points, 0)::int AS recent_points,
       COALESCE(p.cnt, 0)::int AS recent_count,
       s.susp_id, upper(s.period) AS suspended_until,
       CASE WHEN s.susp_id IS NOT NULL THEN 'suspended'
            WHEN COALESCE(p.points, 0) * 2 >= fn_param_int('suspend_threshold') THEN 'warning'
            ELSE 'good' END AS credit_state
FROM app_user u
LEFT JOIN LATERAL (
    SELECT sum(v.points) AS points, count(*) AS cnt FROM violation v
    WHERE v.user_id = u.user_id AND v.status <> 'revoked'
      AND v.created_at > fn_now() - make_interval(days => fn_param_int('violation_window_days'))) p ON true
LEFT JOIN LATERAL (
    SELECT susp_id, period FROM user_suspension s
    WHERE s.user_id = u.user_id AND s.lifted_at IS NULL AND s.period @> fn_now()
    ORDER BY upper(s.period) DESC LIMIT 1) s ON true;

-- 用户持证情况（含是否在有效期内）
CREATE VIEW v_user_cert AS
SELECT uc.user_id, uc.cert_type_id, ct.code, ct.name AS cert_name, ct.max_level,
       uc.level, uc.issued_at, uc.expires_at, uc.status,
       (uc.status = 'valid' AND uc.expires_at > fn_now()) AS effective
FROM user_cert uc JOIN cert_type ct ON ct.cert_type_id = uc.cert_type_id;

-- 按设备、按天汇总的使用统计。历史数据量大时直接聚合较慢，做成物化视图由定时任务刷新。
CREATE MATERIALIZED VIEW mv_device_daily_usage AS
SELECT r.device_id,
       (lower(r.period) AT TIME ZONE fn_tz())::date AS usage_date,
       count(*)::int AS n_total,
       count(*) FILTER (WHERE r.status = 'completed')::int AS n_completed,
       count(*) FILTER (WHERE r.status = 'no_show')::int AS n_no_show,
       count(*) FILTER (WHERE r.status IN ('cancelled', 'revoked', 'rejected', 'expired'))::int AS n_cancelled,
       COALESCE(sum(extract(epoch FROM upper(r.period) - lower(r.period)) / 60)
                FILTER (WHERE r.status IN ('approved', 'in_use', 'completed', 'no_show')), 0)::int AS booked_min,
       COALESCE(sum(extract(epoch FROM r.check_out_at - r.check_in_at) / 60)
                FILTER (WHERE r.status = 'completed'), 0)::int AS used_min
FROM reservation r
GROUP BY r.device_id, (lower(r.period) AT TIME ZONE fn_tz())::date;

-- CONCURRENTLY 刷新要求物化视图上有唯一索引
CREATE UNIQUE INDEX uq_mv_device_daily_usage ON mv_device_daily_usage (device_id, usage_date);
-- 统计按日期区间取数（近 30 天、趋势），唯一索引以设备开头用不上，另建日期索引（见接口压测记录）
CREATE INDEX idx_mv_usage_date ON mv_device_daily_usage (usage_date);

-- 近 30 天设备利用率：实际使用时长 / 开放时长
-- 开放时长 = 每个星期几的开放分钟 × 30 天里该星期几出现的次数（先把 30 天按星期几计数，再与开放时段连接）
CREATE VIEW v_device_utilization_30d AS
WITH days AS (
    SELECT extract(isodow FROM g)::int AS wd, count(*)::int AS n
    FROM generate_series((fn_now() AT TIME ZONE fn_tz())::date - 30,
                         (fn_now() AT TIME ZONE fn_tz())::date - 1, interval '1 day') g
    GROUP BY 1
), open AS (
    SELECT h.device_id, sum(extract(epoch FROM h.close_time - h.open_time) / 60 * days.n)::int AS open_min
    FROM device_open_hours h JOIN days ON days.wd = h.weekday
    GROUP BY h.device_id
), used AS (
    SELECT device_id, sum(booked_min)::int AS booked_min, sum(used_min)::int AS used_min,
           sum(n_total)::int AS n_total, sum(n_completed)::int AS n_completed, sum(n_no_show)::int AS n_no_show
    FROM mv_device_daily_usage
    WHERE usage_date >= (fn_now() AT TIME ZONE fn_tz())::date - 30
      AND usage_date < (fn_now() AT TIME ZONE fn_tz())::date
    GROUP BY device_id
)
SELECT d.device_id, d.name, d.lab_id, d.category_id,
       COALESCE(o.open_min, 0) AS open_min,
       COALESCE(u.booked_min, 0) AS booked_min,
       COALESCE(u.used_min, 0) AS used_min,
       COALESCE(u.n_total, 0) AS n_total,
       COALESCE(u.n_completed, 0) AS n_completed,
       COALESCE(u.n_no_show, 0) AS n_no_show,
       round(100.0 * COALESCE(u.used_min, 0) / NULLIF(o.open_min, 0), 1) AS use_rate,
       round(100.0 * COALESCE(u.n_no_show, 0) / NULLIF(u.n_completed + u.n_no_show, 0), 1) AS no_show_rate
FROM device d
LEFT JOIN open o ON o.device_id = d.device_id
LEFT JOIN used u ON u.device_id = d.device_id
WHERE d.status <> 'retired';

-- 近 90 天各星期、各小时的占用小时数（热力图）
CREATE VIEW v_usage_heatmap AS
SELECT extract(isodow FROM h AT TIME ZONE fn_tz())::int AS weekday,
       extract(hour FROM h AT TIME ZONE fn_tz())::int AS hour,
       count(*)::int AS busy_hours
FROM reservation r
CROSS JOIN LATERAL generate_series(lower(r.period), upper(r.period) - interval '1 minute', interval '1 hour') h
WHERE r.status IN ('approved', 'in_use', 'completed')
  AND lower(r.period) >= fn_now() - interval '90 days' AND lower(r.period) < fn_now()
GROUP BY 1, 2;

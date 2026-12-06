-- =====================================================================
-- perf/gen_bulk.sql：性能测试用的大数据量（在 --seed 初始化后的独立库上执行）
--   用户约 3000 人，设备约 216 台，预约约 100 万条（过去两年 + 未来两周）
-- 批量导入时临时关闭预约表上的业务触发器（状态机校验、日志），导入后重新打开；
-- 排他约束、外键、CHECK 约束始终有效，所以导入的数据同样满足"同一设备时段不重叠"。
-- =====================================================================
\timing on
SET client_min_messages = warning;
SELECT setseed(0.42);

-- 1. 用户：3000 名学生，全部持有安全准入证和电镜证 2 级
INSERT INTO app_user (account, name, role, dept_id, password_hash)
SELECT 'P' || lpad(g::text, 6, '0'), '性能用户' || g, 'student', 1 + g % 5, 'x'
FROM generate_series(1, 3000) g;
INSERT INTO user_cert (user_id, cert_type_id, level, issued_at, expires_at)
SELECT u.user_id, c.cert_type_id, LEAST(c.max_level, 2), now() - interval '3 years', now() + interval '3 years'
FROM app_user u CROSS JOIN cert_type c WHERE u.account LIKE 'P%';

-- 2. 设备：在 16 台种子设备的基础上复制出 200 台（参数、资质要求、开放时间一并复制）
INSERT INTO device (asset_no, name, model, manufacturer, category_id, lab_id, needs_approval, slot_step_min,
                    min_slot_min, max_slot_min, max_advance_days, purchase_value, purchase_date, description)
SELECT 'PERF-' || lpad(g::text, 4, '0'), d.name || '（' || g || ' 号）', d.model, d.manufacturer, d.category_id, d.lab_id,
       d.needs_approval, d.slot_step_min, d.min_slot_min, d.max_slot_min, d.max_advance_days, d.purchase_value,
       d.purchase_date, d.description
FROM generate_series(1, 200) g
JOIN LATERAL (SELECT * FROM device WHERE asset_no NOT LIKE 'PERF-%' ORDER BY device_id OFFSET (g - 1) % 16 LIMIT 1) d ON true;
INSERT INTO device_open_hours (device_id, weekday, open_time, close_time)
SELECT d.device_id, w, '08:00', '22:00' FROM device d CROSS JOIN generate_series(1, 7) w WHERE d.asset_no LIKE 'PERF-%';

-- 3. 预约：每台设备每天 8 个 1 小时时段（8:00 起每 1.5 小时一个），约 75% 被预约
ALTER TABLE reservation DISABLE TRIGGER USER;
INSERT INTO reservation (device_id, user_id, period, purpose, status, check_in_at, check_out_at, created_at, updated_at)
SELECT x.device_id, x.user_id, x.period, '性能测试数据',
       x.st,
       CASE WHEN x.st = 'completed' THEN lower(x.period) - interval '5 minutes' END,
       CASE WHEN x.st = 'completed' THEN upper(x.period) - interval '3 minutes' END,
       lower(x.period) - interval '2 days', lower(x.period) - interval '2 days'
FROM (
    SELECT d.device_id,
           base.uid0 + floor(random() * 3000)::int AS user_id,
           tstzrange(s, s + interval '1 hour') AS period,
           CASE WHEN s > now() THEN (CASE WHEN d.needs_approval AND random() < 0.3 THEN 'pending' ELSE 'approved' END)::res_status
                WHEN r < 0.85 THEN 'completed'::res_status
                WHEN r < 0.88 THEN 'no_show'::res_status
                ELSE 'cancelled'::res_status END AS st
    FROM device d
    -- 性能用户是一次插入的，编号连续；random() 写在每行的表达式里，保证每条预约随机选人
    CROSS JOIN (SELECT min(user_id) AS uid0 FROM app_user WHERE account LIKE 'P%') base
    CROSS JOIN generate_series(date_trunc('day', now()) - interval '730 days', date_trunc('day', now()) + interval '13 days', interval '1 day') day
    CROSS JOIN generate_series(0, 7) k
    CROSS JOIN LATERAL (SELECT day + interval '8 hours' + k * interval '90 minutes' AS s, random() AS r, random() AS p) v
    WHERE v.p < 0.75
) x;
ALTER TABLE reservation ENABLE TRIGGER USER;

REFRESH MATERIALIZED VIEW mv_device_daily_usage;
ANALYZE app_user, user_cert, device, device_open_hours, reservation, mv_device_daily_usage;
SELECT count(*) AS reservations, count(DISTINCT device_id) AS devices, min(lower(period)), max(lower(period)) FROM reservation;
SELECT status, count(*) FROM reservation GROUP BY 1 ORDER BY 2 DESC;
SELECT pg_size_pretty(pg_total_relation_size('reservation')) AS reservation_total_size;

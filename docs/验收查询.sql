-- 在已经初始化的演示库执行。使用同一个只读快照观察各项业务结果。
-- psql -X -v ON_ERROR_STOP=1 -d labreserve -f docs/验收查询.sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- 1. 核对课程报告第 7.13 节的结构统计。排除系统内部触发器。
SELECT (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') AS base_tables,
       (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public') AS indexes,
       (SELECT count(*) FROM pg_views WHERE schemaname = 'public') AS views,
       (SELECT count(*) FROM pg_matviews WHERE schemaname = 'public') AS materialized_views,
       (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal) AS triggers;
SELECT contype, count(*) AS constraint_count
  FROM pg_constraint
 WHERE connamespace = 'public'::regnamespace AND conrelid <> 0
 GROUP BY contype ORDER BY contype;

-- 2. 历史模拟和现场操作都会改变数量。用设备编号、预约编号和候补编号追踪同一次分配。
SELECT status, count(*) AS reservations, count(wait_id) AS from_waitlist
  FROM reservation GROUP BY status ORDER BY status;
SELECT r.res_id, r.device_id, r.period, r.status, r.wait_id, w.status AS queue_status,
       r.check_in_at, r.check_out_at,
       round(extract(epoch FROM r.check_out_at - r.check_in_at) / 60, 1) AS actual_minutes
  FROM reservation r LEFT JOIN waitlist_entry w USING (wait_id)
 ORDER BY r.res_id DESC LIMIT 12;

-- 3. 最新三笔候补预约的状态链。预约表保留当前状态，日志按事件编号还原先后顺序。
SELECT l.res_id, string_agg(l.to_status::text, ' -> ' ORDER BY l.log_id) AS transitions
  FROM reservation_log l
 WHERE l.res_id IN (SELECT res_id FROM reservation WHERE wait_id IS NOT NULL ORDER BY res_id DESC LIMIT 3)
 GROUP BY l.res_id ORDER BY l.res_id DESC;

-- 4. 各列都应为零。排期互斥与实际使用互斥分别检查。
WITH active AS (
    SELECT res_id, device_id, period FROM reservation
     WHERE status IN ('pending', 'offered', 'approved', 'in_use')
), latest AS (
    SELECT DISTINCT ON (res_id) res_id, to_status
      FROM reservation_log ORDER BY res_id, log_id DESC
)
SELECT (SELECT count(*) FROM active a JOIN active b
          ON a.device_id = b.device_id AND a.res_id < b.res_id AND a.period && b.period) AS overlap_pairs,
       (SELECT count(*) FROM (SELECT device_id FROM reservation WHERE status = 'in_use'
          GROUP BY device_id HAVING count(*) > 1) t) AS duplicate_in_use,
       (SELECT count(*) FROM reservation r JOIN waitlist_entry w USING (wait_id)
          WHERE (r.user_id, r.device_id, r.period) IS DISTINCT FROM (w.user_id, w.device_id, w.period)) AS waitlist_mismatch,
       (SELECT count(*) FROM violation v JOIN reservation r USING (res_id)
          WHERE v.user_id <> r.user_id) AS violation_mismatch,
       (SELECT count(*) FROM reservation r LEFT JOIN latest l USING (res_id)
          WHERE r.status IS DISTINCT FROM l.to_status) AS log_mismatch;

-- 5. 设备信息库与分级准入。分开聚合参数和证书要求，避免两个一对多连接重复计数。
WITH params AS (
    SELECT device_id, count(*) AS param_count FROM device_param GROUP BY device_id
), requirements AS (
    SELECT r.device_id, string_agg(c.name || ' ' || r.min_level || ' 级', '、'
                                  ORDER BY r.cert_type_id) AS required_certs
      FROM device_requirement r JOIN cert_type c USING (cert_type_id)
     GROUP BY r.device_id
)
SELECT d.asset_no, d.name, d.status, coalesce(p.param_count, 0) AS param_count,
       coalesce(q.required_certs, '无操作证要求') AS required_certs, d.needs_approval
  FROM device d LEFT JOIN params p USING (device_id) LEFT JOIN requirements q USING (device_id)
 ORDER BY d.asset_no;

SELECT status, count(*) AS applications FROM cert_application GROUP BY status ORDER BY status;
SELECT status, count(*) AS violations, sum(points) AS recorded_points
  FROM violation GROUP BY status ORDER BY status;

-- 6. 逐条验证历史，不能只比较最后的状态。每个对象首条日志的前态均应为空。
-- 按日志编号排序，同一测试时刻发生的多步流转也能还原。按现行流转规则核对本版数据。
WITH history AS (
    SELECT 'reservation' AS entity, res_id AS id, log_id,
           from_status::text AS src, to_status::text AS dst FROM reservation_log
    UNION ALL
    SELECT 'device', device_id, log_id, from_status::text, to_status::text FROM device_status_log
), rules AS (
    SELECT 'reservation' AS entity, from_status::text AS src, to_status::text AS dst
      FROM res_status_transition
    UNION ALL
    SELECT 'device', from_status::text, to_status::text FROM device_status_transition
), ordered AS (
    SELECT *, lag(dst) OVER (PARTITION BY entity, id ORDER BY log_id) AS prev
      FROM history
)
SELECT o.entity, count(*) AS events,
       count(*) FILTER (WHERE o.src IS DISTINCT FROM o.prev) AS broken_links,
       count(*) FILTER (WHERE o.src IS NOT NULL AND t.src IS NULL) AS illegal_steps,
       count(*) FILTER (WHERE o.entity = 'reservation' AND o.prev IS NULL
                          AND o.dst NOT IN ('pending', 'approved', 'offered')) AS invalid_starts
  FROM ordered o LEFT JOIN rules t USING (entity, src, dst)
 GROUP BY o.entity ORDER BY o.entity;

-- 7. 复核设备当前状态、候补交接、等级上限和违规责任。异常数预期均为零。
-- 已接受的候补可以继续审批、签到或取消，依据离开 offered 的首次流转判断是否接受。
WITH latest_device AS (
    SELECT DISTINCT ON (device_id) device_id, to_status
      FROM device_status_log ORDER BY device_id, log_id DESC
), handover AS (
    SELECT DISTINCT ON (res_id) res_id, to_status
      FROM reservation_log WHERE from_status = 'offered' ORDER BY res_id, log_id
)
SELECT (SELECT count(*) FROM device d LEFT JOIN latest_device l USING (device_id)
          WHERE d.status IS DISTINCT FROM l.to_status) AS device_log_mismatch,
       (SELECT count(*) FROM waitlist_entry w LEFT JOIN reservation r USING (wait_id)
          LEFT JOIN handover h USING (res_id)
          WHERE (w.status = 'offered') <> coalesce(r.status = 'offered', false)
             OR (w.status = 'accepted') <> coalesce(h.to_status IN ('pending', 'approved'), false)
             OR (w.status = 'waiting' AND r.res_id IS NOT NULL)) AS handover_mismatch,
       (SELECT count(*) FROM device_requirement r JOIN cert_type c USING (cert_type_id)
          WHERE r.min_level > c.max_level) AS invalid_requirements,
       (SELECT count(*) FROM user_cert u JOIN cert_type c USING (cert_type_id)
          WHERE u.level > c.max_level) AS invalid_cert_levels,
       (SELECT count(*) FROM user_suspension s JOIN violation v ON v.vio_id = s.trigger_vio_id
          WHERE s.user_id <> v.user_id) AS suspension_mismatch;
ROLLBACK;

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
ROLLBACK;

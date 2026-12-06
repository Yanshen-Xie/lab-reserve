-- t08 应用账号 labres_app 的最小权限：业务表只能通过存储过程修改
SELECT t.at(0, '08:00');
GRANT USAGE ON SCHEMA t TO labres_app;
SET LOCAL ROLE labres_app;

SELECT t.eq(current_user::text, 'labres_app', '以应用账号身份执行');

-- 直接改写业务表一律被拒绝（42501 权限不足）
SELECT t.throws(format($$INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
                         VALUES (%s, %s, tstzrange(%L, %L), '绕过存储过程', 'approved', now(), now())$$,
                       t.dev('ATC-EM-0001'), t.uid('24310101'), t.ts(1, '10:00'), t.ts(1, '11:00')),
                '42501', '不能直接插入预约');
SELECT t.throws($$UPDATE reservation SET status = 'cancelled'$$, '42501', '不能直接修改预约状态');
SELECT t.throws($$DELETE FROM reservation_log$$, '42501', '不能删除状态日志');
SELECT t.throws(format($$INSERT INTO violation (user_id, vio_type, points, description, created_at)
                         VALUES (%s, 'RULE', 3, '伪造违规', now())$$, t.uid('24310101')), '42501', '不能直接写违规记录');
SELECT t.throws($$UPDATE user_cert SET level = 3$$, '42501', '不能直接改证书等级');
SELECT t.throws($$DELETE FROM user_suspension$$, '42501', '不能删除暂停记录');
SELECT t.throws(format($$UPDATE device SET status = 'fault' WHERE device_id = %s$$, t.dev('ATC-EM-0001')),
                '42501', '设备状态列不能直接修改（列级权限）');
SELECT t.throws(format($$SELECT fn_notify(%s, 'x', '伪造', '伪造通知')$$, t.uid('24310101')), '42501', '内部函数不能直接调用');
SELECT t.throws($$REFRESH MATERIALIZED VIEW mv_device_daily_usage$$, '42501', '不能直接刷新物化视图');

-- 允许直接维护的管理数据
DO $$
BEGIN
    UPDATE device SET description = '权限测试' WHERE device_id = t.dev('ATC-EM-0001');
    PERFORM t.ok(FOUND, '可以修改设备的非状态字段');
    UPDATE notification SET is_read = true WHERE user_id = t.uid('24310101');
    PERFORM t.ok(true, '可以把通知标为已读');
END $$;

-- 通过存储过程完成业务（以所有者身份执行，触发器照常工作）
DO $$
DECLARE r bigint;
BEGIN
    r := t.book('24310101', 'ATC-EM-0001', 1, '10:00', '11:00');
    PERFORM t.ok(r > 0, '通过存储过程可以预约');
    PERFORM t.eq((SELECT count(*) FROM reservation_log WHERE res_id = r)::int, 1, '触发器照常写入状态日志');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'cancelled'::res_status, '通过存储过程可以取消');
    PERFORM sp_set_device_status(t.uid('lab_chen'), t.dev('ATC-EM-0003'), 'maintenance', '权限测试');
    PERFORM t.eq((SELECT status FROM device WHERE device_id = t.dev('ATC-EM-0003')), 'maintenance'::device_status,
                 '通过存储过程可以改设备状态');
    CALL sp_refresh_stats();
    PERFORM t.ok(true, '通过过程可以刷新物化视图');
    PERFORM t.ok((sp_run_jobs() ->> 'no_show') IS NOT NULL, '可以执行定时任务');
END $$;

RESET ROLE;

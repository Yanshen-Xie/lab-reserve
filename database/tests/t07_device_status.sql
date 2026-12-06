-- t07 设备状态流转、停机维护、空闲时段计算
SELECT t.at(0, '08:00');

-- 状态机
DO $$
DECLARE r1 bigint; r2 bigint; r3 bigint; w bigint; n int;
BEGIN
    r1 := t.book('24310101', 'ATC-EM-0001', 1, '10:00', '12:00');
    r2 := t.book('24310102', 'ATC-EM-0001', 2, '10:00', '12:00');
    w := sp_join_waitlist(t.uid('T1004'), t.dev('ATC-EM-0001'), t.ts(2, '10:00'), t.ts(2, '12:00'), '候补');
    r3 := t.book('24310102', 'ATC-EM-0001', 0, '09:00', '10:00');
    PERFORM t.at(0, '09:00');
    PERFORM sp_check_in(t.uid('24310102'), r3);

    PERFORM t.throws(format('SELECT sp_set_device_status(%s, %s, %L, %L)', t.uid('lab_wang'), t.dev('ATC-EM-0001'),
                            'fault', '测试'), 'LR403', '非负责人不能改设备状态');
    PERFORM t.throws(format('SELECT sp_set_device_status(%s, %s, %L, %L)', t.uid('lab_chen'), t.dev('ATC-EM-0001'),
                            'fault', ''), 'LR400', '改状态必须写原因');
    PERFORM t.throws(format('SELECT sp_set_device_status(%s, %s, %L, %L)', t.uid('lab_chen'), t.dev('ATC-EM-0001'),
                            'available', '测试'), 'LR409', '已是该状态', '已处于');
    n := sp_set_device_status(t.uid('lab_chen'), t.dev('ATC-EM-0001'), 'fault', '电子枪发射电流不稳');
    PERFORM t.eq(n, 2, '故障时撤销 2 个未开始的预约');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r1), 'revoked'::res_status, '未开始的预约被撤销');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r3), 'in_use'::res_status, '正在使用的预约不受影响');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w), 'cancelled'::wait_status, '排队中的候补被取消');
    PERFORM t.ok((SELECT cancel_reason FROM reservation WHERE res_id = r1) LIKE '%电子枪%', '撤销原因带上故障说明');
    PERFORM t.eq((SELECT count(*) FROM notification WHERE res_id IN (r1, r2) AND kind = 'revoked')::int, 2, '两位预约人都收到通知');
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id IN (r1, r2))::int, 0, '设备原因撤销不记违规');
    PERFORM t.ok(EXISTS (SELECT 1 FROM device_status_log WHERE device_id = t.dev('ATC-EM-0001') AND from_status = 'available'
                         AND to_status = 'fault' AND changed_by = t.uid('lab_chen') AND reason = '电子枪发射电流不稳'),
                 '状态日志记录前后状态、操作人和原因');
    PERFORM t.throws(t.book_sql('24310101', 'ATC-EM-0001', 3, '10:00', '11:00'), 'LR409', '故障设备不能预约', '故障');
    PERFORM t.ok(NOT EXISTS (SELECT fn_device_free_slots(t.dev('ATC-EM-0001'), t.ts(3, '00:00')::date)),
                 '故障设备没有空闲时段');

    PERFORM sp_set_device_status(t.uid('lab_chen'), t.dev('ATC-EM-0001'), 'maintenance', '厂家维修');
    PERFORM sp_set_device_status(t.uid('lab_chen'), t.dev('ATC-EM-0001'), 'available', '维修完成');
    PERFORM t.eq((SELECT string_agg(to_status::text, '>' ORDER BY log_id) FROM device_status_log
                  WHERE device_id = t.dev('ATC-EM-0001')), 'available>fault>maintenance>available', '完整状态历史（含入库）');
    PERFORM t.ok(t.book('24310101', 'ATC-EM-0001', 3, '10:00', '11:00') > 0, '恢复后可以预约');

    PERFORM sp_set_device_status(t.uid('admin'), t.dev('MSE-TA-0001'), 'retired', '设备报废');
    PERFORM t.throws(format('SELECT sp_set_device_status(%s, %s, %L, %L)', t.uid('admin'), t.dev('MSE-TA-0001'),
                            'available', '想恢复'), 'LR409', '报废是终态，不能恢复', '不能从 retired');
    PERFORM t.throws(format($q$UPDATE device SET status = 'available' WHERE device_id = %s$q$, t.dev('MSE-TA-0001')),
                     'LR409', '直接改表也不能违反设备状态机');
END $$;

-- 停机维护
DO $$
DECLARE r1 bigint; r2 bigint; r3 bigint; n int; v_dt int;
BEGIN
    PERFORM t.at(0, '12:00');
    r1 := t.book('24310101', 'MSE-XRD-0001', 1, '09:00', '10:00');
    r2 := t.book('24310102', 'MSE-XRD-0001', 1, '15:00', '16:00');
    r3 := t.book('24310102', 'MSE-XRD-0001', 1, '11:30', '12:30');
    PERFORM t.throws(format('SELECT sp_add_downtime(%s, %s, %L, %L, %L)', t.uid('lab_wang'), t.dev('MSE-XRD-0001'),
                            t.ts(1, '08:00'), t.ts(1, '12:00'), '保养'), 'LR403', '非负责人不能安排停机');
    PERFORM t.throws(format('SELECT sp_add_downtime(%s, %s, %L, %L, %L)', t.uid('lab_chen'), t.dev('MSE-XRD-0001'),
                            t.ts(1, '12:00'), t.ts(1, '08:00'), '保养'), 'LR400', '停机结束要晚于开始');
    n := sp_add_downtime(t.uid('lab_chen'), t.dev('MSE-XRD-0001'), t.ts(1, '08:00'), t.ts(1, '12:00'), '更换 X 射线管');
    PERFORM t.eq(n, 2, '撤销与停机时段重叠的 2 个预约（含部分重叠）');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r3), 'revoked'::res_status, '部分重叠的也撤销');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r2), 'approved'::res_status, '不重叠的保留');
    PERFORM t.throws(format('SELECT sp_add_downtime(%s, %s, %L, %L, %L)', t.uid('lab_chen'), t.dev('MSE-XRD-0001'),
                            t.ts(1, '11:00'), t.ts(1, '13:00'), '再保养'), 'LR409', '停机时段不能重叠', '重叠');

    -- 空闲时段 = 开放 08:00–22:00 减去 停机 08:00–12:00 减去 预约 15:00–16:00
    PERFORM t.eq((SELECT string_agg(to_char(lower(s) AT TIME ZONE fn_tz(), 'HH24:MI') || '-' ||
                                    to_char(upper(s) AT TIME ZONE fn_tz(), 'HH24:MI'), ',' ORDER BY s)
                  FROM fn_device_free_slots(t.dev('MSE-XRD-0001'), t.ts(1, '00:00')::date) s),
                 '12:00-15:00,16:00-22:00', '空闲时段由多区间相减得到');
    PERFORM t.eq((SELECT string_agg(to_char(lower(s) AT TIME ZONE fn_tz(), 'HH24:MI') || '-' ||
                                    to_char(upper(s) AT TIME ZONE fn_tz(), 'HH24:MI'), ',' ORDER BY s)
                  FROM fn_device_free_slots(t.dev('MSE-XRD-0001'), t.ts(0, '00:00')::date) s),
                 '12:00-22:00', '当天已过去的时间不算空闲');
    PERFORM t.eq((SELECT count(*) FROM fn_device_free_slots(t.dev('MSE-XRD-0001'), t.ts(6, '00:00')::date))::int, 0,
                 '周日不开放没有空闲时段');

    SELECT downtime_id INTO v_dt FROM device_downtime WHERE device_id = t.dev('MSE-XRD-0001');
    PERFORM t.throws(format('SELECT sp_remove_downtime(%s, %s)', t.uid('lab_li'), v_dt), 'LR403', '非负责人不能删除停机');
    PERFORM sp_remove_downtime(t.uid('lab_chen'), v_dt);
    PERFORM t.ok(t.book('24310101', 'MSE-XRD-0001', 1, '09:00', '10:00') > 0, '删除停机后可以重新预约');
END $$;

-- 视图与统计
DO $$
DECLARE r bigint;
BEGIN
    PERFORM t.at(1, '08:00');
    r := t.book('24310102', 'ATC-EM-0003', 1, '09:00', '11:00');
    PERFORM t.at(1, '09:00');
    PERFORM sp_check_in(t.uid('24310102'), r);
    PERFORM t.at(1, '10:30');
    PERFORM sp_check_out(t.uid('24310102'), r);
    REFRESH MATERIALIZED VIEW mv_device_daily_usage;
    PERFORM t.eq((SELECT booked_min FROM mv_device_daily_usage WHERE device_id = t.dev('ATC-EM-0003')
                  AND usage_date = t.ts(1, '00:00')::date), 120, '统计预约时长 120 分钟');
    PERFORM t.eq((SELECT used_min FROM mv_device_daily_usage WHERE device_id = t.dev('ATC-EM-0003')
                  AND usage_date = t.ts(1, '00:00')::date), 90, '统计实际使用 90 分钟');
    PERFORM t.eq((SELECT json_array_length(requirements) FROM v_device_overview WHERE device_id = t.dev('ATC-EM-0001')), 2,
                 '设备总览带出 2 项资质要求');
    PERFORM t.eq((SELECT user_name FROM v_reservation_detail WHERE res_id = r), '刘思琪'::varchar, '预约明细带出预约人姓名');
END $$;

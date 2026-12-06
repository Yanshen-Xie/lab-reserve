-- t03 预约状态流转：取消、撤销、审批、签到、签退、爽约、超时、自动签退、非法流转
SELECT t.at(0, '08:00');

-- 取消与撤销的权限
DO $$
DECLARE r bigint;
BEGIN
    r := t.book('24310101', 'ATC-EM-0001', 0, '14:00', '16:00');
    PERFORM t.throws(format('SELECT sp_cancel_reservation(%s, %s)', t.uid('24310102'), r), 'LR403', '不能取消别人的预约');
    PERFORM t.throws(format('SELECT sp_cancel_reservation(%s, %s, %L)', t.uid('lab_wang'), r, '测试'), 'LR403',
                     '其他实验室的管理员不能撤销');
    PERFORM t.throws(format('SELECT sp_cancel_reservation(%s, %s)', t.uid('lab_chen'), r), 'LR400',
                     '管理员撤销必须填写原因', '原因');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'cancelled'::res_status, '本人提前 6 小时取消');
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id = r)::int, 0, '提前取消不记违规');
    PERFORM t.throws(format('SELECT sp_cancel_reservation(%s, %s)', t.uid('24310101'), r), 'LR409', '不能重复取消');

    r := t.book('24310101', 'ATC-EM-0001', 0, '16:00', '17:00');
    PERFORM sp_cancel_reservation(t.uid('lab_chen'), r, '临时接待校外专家');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'revoked'::res_status, '负责人撤销记为 revoked');
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id = r)::int, 0, '被撤销不记违规');
    PERFORM t.ok(EXISTS (SELECT 1 FROM notification WHERE res_id = r AND user_id = t.uid('24310101') AND kind = 'revoked'),
                 '被撤销的人收到通知');
    PERFORM t.eq((SELECT changed_by FROM reservation_log WHERE res_id = r AND to_status = 'revoked'), t.uid('lab_chen'),
                 '撤销日志记录操作人是管理员');

    -- 开始前 2 小时以内取消：记临近取消 1 分
    r := t.book('24310101', 'ATC-EM-0001', 0, '18:00', '19:00');
    PERFORM t.at(0, '16:30');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r);
    PERFORM t.eq((SELECT vio_type FROM violation WHERE res_id = r), 'LATE_CANCEL'::varchar, '临近取消记违规');
    PERFORM t.eq((SELECT points FROM violation WHERE res_id = r), 1::smallint, '临近取消扣 1 分');
END $$;

-- 签到与签退
DO $$
DECLARE r bigint;
BEGIN
    PERFORM t.at(0, '17:00');
    r := t.book('24310101', 'ATC-EM-0001', 1, '10:00', '11:00');
    PERFORM t.at(1, '09:40');
    PERFORM t.throws(format('SELECT sp_check_in(%s, %s)', t.uid('24310101'), r), 'LR409', '开始前 20 分钟不能签到', '最早');
    PERFORM t.at(1, '09:45');
    PERFORM t.throws(format('SELECT sp_check_in(%s, %s)', t.uid('24310102'), r), 'LR404', '不能替别人签到');
    PERFORM sp_check_in(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'in_use'::res_status, '开始前 15 分钟可以签到');
    PERFORM t.throws(format('SELECT sp_cancel_reservation(%s, %s)', t.uid('24310101'), r), 'LR409', '使用中不能取消');
    PERFORM t.throws(format('SELECT sp_check_in(%s, %s)', t.uid('24310101'), r), 'LR409', '不能重复签到');
    PERFORM t.at(1, '10:50');
    PERFORM sp_check_out(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'completed'::res_status, '签退后完成');
    PERFORM t.eq((SELECT check_out_at FROM reservation WHERE res_id = r), t.ts(1, '10:50'), '记录签退时间');
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id = r)::int, 0, '提前签退不记违规');
    PERFORM t.eq((SELECT string_agg(to_status::text, '>' ORDER BY log_id) FROM reservation_log WHERE res_id = r),
                 'approved>in_use>completed', '状态日志完整记录三次流转');
END $$;

-- 爽约：过了签到宽限仍未签到，由定时任务判定；重复执行不重复记违规
DO $$
DECLARE
    r    bigint;
    v_j  jsonb;
BEGIN
    PERFORM t.at(1, '11:00');
    r := t.book('24310101', 'ATC-EM-0001', 1, '13:00', '14:00');
    PERFORM t.at(1, '13:16');
    PERFORM t.throws(format('SELECT sp_check_in(%s, %s)', t.uid('24310101'), r), 'LR409', '超过 15 分钟宽限不能签到', '时限');
    v_j := sp_run_jobs();
    PERFORM t.eq((v_j ->> 'no_show')::int, 1, '定时任务判定 1 个爽约');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'no_show'::res_status, '状态变为爽约');
    PERFORM t.eq((SELECT points FROM violation WHERE res_id = r AND vio_type = 'NO_SHOW'), 3::smallint, '爽约扣 3 分');
    PERFORM t.ok(EXISTS (SELECT 1 FROM reservation_log WHERE res_id = r AND to_status = 'no_show' AND changed_by IS NULL),
                 '系统处理的日志操作人为空');
    v_j := sp_run_jobs();
    PERFORM t.eq((v_j ->> 'no_show')::int, 0, '再次执行定时任务不重复处理');
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id = r)::int, 1, '违规只记一次');
END $$;

-- 超时签退与自动签退
DO $$
DECLARE r1 bigint; r2 bigint; v_j jsonb;
BEGIN
    PERFORM t.at(1, '11:00');
    r1 := t.book('24310102', 'ATC-EM-0001', 1, '15:00', '16:00');
    r2 := t.book('24310102', 'ATC-EM-0001', 1, '17:00', '18:00');
    PERFORM t.at(1, '14:50');
    PERFORM sp_check_in(t.uid('24310102'), r1);
    PERFORM t.at(1, '16:10');
    PERFORM sp_check_out(t.uid('24310102'), r1);
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id = r1)::int, 0, '超时 10 分钟以内不记违规');
    PERFORM t.at(1, '17:00');
    PERFORM sp_check_in(t.uid('24310102'), r2);
    PERFORM t.at(1, '18:59');
    v_j := sp_run_jobs();
    PERFORM t.eq((v_j ->> 'auto_checkout')::int, 0, '结束后 59 分钟还不自动签退');
    PERFORM t.at(1, '19:01');
    v_j := sp_run_jobs();
    PERFORM t.eq((v_j ->> 'auto_checkout')::int, 1, '结束 1 小时后系统自动签退');
    PERFORM t.eq((SELECT check_out_at FROM reservation WHERE res_id = r2), t.ts(1, '18:00'), '自动签退按预约结束时间记');

    r1 := t.book('24310102', 'ATC-EM-0001', 2, '09:00', '10:00');
    PERFORM t.at(2, '09:00');
    PERFORM sp_check_in(t.uid('24310102'), r1);
    PERFORM t.at(2, '10:25');
    PERFORM sp_check_out(t.uid('lab_chen'), r1);
    PERFORM t.eq((SELECT points FROM violation WHERE res_id = r1 AND vio_type = 'OVERTIME'), 2::smallint,
                 '超时 25 分钟记超时违规（管理员代为签退）');
    PERFORM t.ok((SELECT description FROM violation WHERE res_id = r1) LIKE '%25 分钟%', '违规说明写明超时分钟数');
END $$;

-- 审批
DO $$
DECLARE r bigint; r2 bigint; v_j jsonb;
BEGIN
    PERFORM t.at(2, '11:00');
    r := sp_create_reservation(t.uid('24310104'), t.dev('ATC-EM-0002'), t.ts(3, '09:00'), t.ts(3, '11:00'), '高分辨成像');
    PERFORM t.throws(format('SELECT sp_review_reservation(%s, %s, true)', t.uid('lab_wang'), r), 'LR403',
                     '其他实验室管理员不能审批');
    PERFORM t.throws(format('SELECT sp_review_reservation(%s, %s, true)', t.uid('24310101'), r), 'LR403',
                     '学生不能审批');
    PERFORM t.throws(format('SELECT sp_review_reservation(%s, %s, false)', t.uid('lab_chen'), r), 'LR400',
                     '驳回必须填写理由', '理由');
    PERFORM t.throws(format('SELECT sp_check_in(%s, %s)', t.uid('24310104'), r), 'LR409', '待审批不能签到');
    PERFORM sp_review_reservation(t.uid('lab_chen'), r, false, '样品需先做导电处理');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'rejected'::res_status, '驳回');
    PERFORM t.ok((SELECT note FROM reservation_log WHERE res_id = r AND to_status = 'rejected') LIKE '%导电处理%',
                 '驳回理由写进状态日志');
    PERFORM t.throws(format('SELECT sp_review_reservation(%s, %s, true)', t.uid('lab_chen'), r), 'LR409', '不能重复审批');

    r := sp_create_reservation(t.uid('24310104'), t.dev('ATC-EM-0002'), t.ts(3, '09:00'), t.ts(3, '11:00'), '高分辨成像');
    PERFORM sp_review_reservation(t.uid('admin'), r, true);
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'approved'::res_status, '系统管理员可以审批任何设备');
    PERFORM t.eq((SELECT reviewer_id FROM reservation WHERE res_id = r), t.uid('admin'), '记录审批人');

    -- 到开始时间仍未审批：失效
    r2 := sp_create_reservation(t.uid('24310104'), t.dev('ATC-EM-0002'), t.ts(4, '09:00'), t.ts(4, '11:00'), '补测');
    PERFORM t.at(4, '09:00');
    PERFORM t.throws(format('SELECT sp_review_reservation(%s, %s, true)', t.uid('lab_chen'), r2), 'LR409',
                     '开始后不能再审批', '已过');
    v_j := sp_run_jobs();
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r2), 'expired'::res_status, '超时未审批自动失效');
END $$;

-- 非法流转与不可修改字段（直接改表也会被触发器拦下）
DO $$
DECLARE r bigint;
BEGIN
    SELECT res_id INTO r FROM reservation WHERE status = 'completed' LIMIT 1;
    PERFORM t.throws(format($q$UPDATE reservation SET status = 'approved' WHERE res_id = %s$q$, r), 'LR409',
                     '已完成不能回到已确认', '不能从 completed 变为 approved');
    SELECT res_id INTO r FROM reservation WHERE status = 'no_show' LIMIT 1;
    PERFORM t.throws(format($q$UPDATE reservation SET status = 'in_use', check_in_at = fn_now() WHERE res_id = %s$q$, r),
                     'LR409', '爽约后不能补签到');
    PERFORM t.at(4, '10:00');
    r := t.book('24310101', 'ATC-EM-0001', 5, '10:00', '11:00');
    PERFORM t.throws(format($q$UPDATE reservation SET period = tstzrange(%L, %L) WHERE res_id = %s$q$,
                            t.ts(5, '11:00'), t.ts(5, '12:00'), r), 'LR409', '预约时段不能直接修改', '不能修改');
    PERFORM t.throws(format($q$UPDATE reservation SET status = 'completed' WHERE res_id = %s$q$, r), 'LR409',
                     '已确认不能跳过签到直接完成');
END $$;

-- 开始前提醒、证书到期提醒（每条只发一次）
DO $$
DECLARE r bigint; v_j jsonb;
BEGIN
    PERFORM t.at(5, '08:00');
    r := t.book('24310101', 'ATC-EM-0003', 5, '11:00', '12:00');
    PERFORM t.at(5, '09:59');
    PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT count(*) FROM notification WHERE res_id = r AND kind = 'remind')::int, 0, '开始前 61 分钟还不提醒');
    PERFORM t.at(5, '10:01');
    PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT count(*) FROM notification WHERE res_id = r AND kind = 'remind')::int, 1, '开始前 1 小时内发送提醒');
    PERFORM t.at(5, '10:30');
    PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT count(*) FROM notification WHERE res_id = r AND kind = 'remind')::int, 1, '提醒只发一次');

    UPDATE user_cert SET expires_at = t.ts(20, '00:00'), reminded_at = NULL
    WHERE user_id = t.uid('24330305') AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'SAFE');
    PERFORM sp_run_jobs();
    PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT count(*) FROM notification WHERE user_id = t.uid('24330305') AND title = '操作证即将到期')::int, 1,
                 '30 天内到期的证书提醒一次');
END $$;

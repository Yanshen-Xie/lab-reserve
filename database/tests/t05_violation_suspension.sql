-- t05 违规累计与暂停：两次爽约触发暂停、暂停撤销后续预约、申诉通过后自动恢复、手工记录违规
-- 违规窗口 90 天，暂停线 6 分，暂停 14 天；爽约 3 分
SELECT t.at(0, '08:00');

DO $$
DECLARE r1 bigint; r2 bigint; r3 bigint; w bigint; v_vio bigint; v_susp bigint;
BEGIN
    -- 24330305 只有安全准入证，可以用同步热分析仪 MSE-TA-0001
    r1 := t.book('24330305', 'MSE-TA-0001', 0, '09:00', '10:00');
    r2 := t.book('24330305', 'MSE-TA-0001', 0, '11:00', '12:00');
    r3 := t.book('24330305', 'MSE-TA-0001', 2, '10:00', '11:00');
    PERFORM t.book('24310101', 'MSE-TA-0001', 3, '10:00', '12:00');
    w := sp_join_waitlist(t.uid('24330305'), t.dev('MSE-TA-0001'), t.ts(3, '10:00'), t.ts(3, '11:00'), '候补');

    PERFORM t.at(0, '09:20');
    PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT recent_points FROM v_user_credit WHERE user_id = t.uid('24330305')), 3, '第一次爽约后 3 分');
    PERFORM t.eq((SELECT credit_state FROM v_user_credit WHERE user_id = t.uid('24330305')), 'warning', '达到暂停线一半时为警告');
    PERFORM t.ok(NOT fn_is_suspended(t.uid('24330305'), fn_now()), '3 分还未暂停');

    PERFORM t.at(0, '11:20');
    PERFORM sp_run_jobs();
    SELECT susp_id INTO v_susp FROM user_suspension WHERE user_id = t.uid('24330305');
    PERFORM t.ok(v_susp IS NOT NULL, '累计 6 分自动暂停');
    PERFORM t.eq((SELECT upper(period) FROM user_suspension WHERE susp_id = v_susp), t.ts(14, '11:20'), '暂停 14 天');
    PERFORM t.eq((SELECT credit_state FROM v_user_credit WHERE user_id = t.uid('24330305')), 'suspended', '信用视图显示暂停');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r3), 'revoked'::res_status, '暂停期内的预约被撤销');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w), 'cancelled'::wait_status, '暂停时排队中的候补被取消');
    PERFORM t.throws(t.book_sql('24330305', 'MSE-TA-0001', 4, '10:00', '11:00'), 'LR403', '暂停期内不能预约', '暂停');

    -- 申诉第二次爽约
    SELECT vio_id INTO v_vio FROM violation WHERE res_id = r2;
    PERFORM t.throws(format('SELECT sp_appeal_violation(%s, %s, %L)', t.uid('24330305'), v_vio, '有事'), 'LR400',
                     '申诉理由太短', '不少于 5');
    PERFORM t.throws(format('SELECT sp_appeal_violation(%s, %s, %L)', t.uid('24310101'), v_vio, '替别人申诉一下'), 'LR404',
                     '不能替别人申诉');
    PERFORM sp_appeal_violation(t.uid('24330305'), v_vio, '实验楼临时停电，现场无法签到，已有楼宇通知为证');
    PERFORM t.eq((SELECT status FROM violation WHERE vio_id = v_vio), 'appealing'::vio_status, '进入申诉中');
    PERFORM t.eq((SELECT recent_points FROM v_user_credit WHERE user_id = t.uid('24330305')), 6, '申诉中仍计分');
    PERFORM t.throws(format('SELECT sp_appeal_violation(%s, %s, %L)', t.uid('24330305'), v_vio, '再申诉一次试试'), 'LR409',
                     '不能重复申诉');
    PERFORM t.throws(format('SELECT sp_handle_appeal(%s, %s, true, %L)', t.uid('lab_wang'), v_vio, '同意'), 'LR403',
                     '非该设备负责人不能处理申诉');
    PERFORM t.throws(format('SELECT sp_handle_appeal(%s, %s, true, %L)', t.uid('lab_chen'), v_vio, ''), 'LR400',
                     '处理申诉必须填意见');
    PERFORM t.at(0, '15:00');
    PERFORM sp_handle_appeal(t.uid('lab_chen'), v_vio, true, '经核实当日确有停电');
    PERFORM t.eq((SELECT status FROM violation WHERE vio_id = v_vio), 'revoked'::vio_status, '申诉通过，违规撤销');
    PERFORM t.eq((SELECT recent_points FROM v_user_credit WHERE user_id = t.uid('24330305')), 3, '撤销后回到 3 分');
    PERFORM t.ok((SELECT lifted_at FROM user_suspension WHERE susp_id = v_susp) IS NOT NULL, '分数回落，自动解除暂停');
    PERFORM t.ok(NOT fn_is_suspended(t.uid('24330305'), fn_now()), '解除后不再处于暂停');
    PERFORM t.ok(t.book('24330305', 'MSE-TA-0001', 4, '10:00', '11:00') > 0, '解除后可以重新预约');

    -- 申诉期 7 天
    SELECT vio_id INTO v_vio FROM violation WHERE res_id = r1;
    PERFORM t.at(7, '09:21');
    PERFORM t.throws(format('SELECT sp_appeal_violation(%s, %s, %L)', t.uid('24330305'), v_vio, '超过七天才想起来申诉'),
                     'LR409', '超过 7 天不能申诉', '申诉期');
END $$;

-- 手工记录违规：权限、幂等、重度违规直接暂停、系统管理员手工解除
DO $$
DECLARE r bigint; v bigint; v_susp bigint;
BEGIN
    PERFORM t.at(0, '08:00');
    r := t.book('24310102', 'ATC-EM-0001', 0, '09:00', '10:00');
    PERFORM t.at(0, '09:00');
    PERFORM sp_check_in(t.uid('24310102'), r);
    PERFORM t.at(0, '10:00');
    PERFORM sp_check_out(t.uid('24310102'), r);

    PERFORM t.throws(format('SELECT sp_record_violation(%s, %s, %s, %L, NULL, %L)', t.uid('lab_wang'), t.uid('24310102'), r,
                            'RULE', '未清理'), 'LR403', '非负责人不能记录违规');
    PERFORM t.throws(format('SELECT sp_record_violation(%s, %s, %s, %L, NULL, %L)', t.uid('lab_chen'), t.uid('24310101'), r,
                            'RULE', '未清理'), 'LR400', '违规人必须是预约人');
    PERFORM t.throws(format('SELECT sp_record_violation(%s, %s, NULL, %L, NULL, %L)', t.uid('lab_chen'), t.uid('24310102'),
                            'RULE', '未清理'), 'LR403', '不关联预约的违规只能系统管理员记录');
    PERFORM t.throws(format('SELECT sp_record_violation(%s, %s, %s, %L, NULL, %L)', t.uid('lab_chen'), t.uid('24310102'), r,
                            'NOPE', '未清理'), 'LR400', '违规类型必须存在');
    v := sp_record_violation(t.uid('lab_chen'), t.uid('24310102'), r, 'RULE', NULL, '使用后未清理样品台');
    PERFORM t.eq((SELECT points FROM violation WHERE vio_id = v), 3::smallint, '不填分数时取类型默认分');
    PERFORM t.throws(format('SELECT sp_record_violation(%s, %s, %s, %L, NULL, %L)', t.uid('lab_chen'), t.uid('24310102'), r,
                            'RULE', '再记一次'), 'LR409', '同一预约同类违规不能重复记', '记录过');
    PERFORM t.ok(NOT fn_is_suspended(t.uid('24310102'), fn_now()), '3 分未暂停');
    PERFORM sp_record_violation(t.uid('lab_chen'), t.uid('24310102'), r, 'DAMAGE', NULL, '违规操作导致样品台卡死');
    SELECT susp_id INTO v_susp FROM user_suspension WHERE user_id = t.uid('24310102') AND lifted_at IS NULL;
    PERFORM t.ok(v_susp IS NOT NULL, '损坏设备 6 分，累计 9 分立即暂停');

    PERFORM t.throws(format('SELECT sp_lift_suspension(%s, %s)', t.uid('lab_chen'), v_susp), 'LR403',
                     '设备管理员不能手工解除暂停');
    PERFORM sp_lift_suspension(t.uid('admin'), v_susp);
    PERFORM t.ok(NOT fn_is_suspended(t.uid('24310102'), fn_now()), '系统管理员手工解除暂停');
    PERFORM t.throws(format('SELECT sp_lift_suspension(%s, %s)', t.uid('admin'), v_susp), 'LR409', '不能重复解除');
END $$;

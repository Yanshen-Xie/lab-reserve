-- t04 候补队列：加入条件、排队顺序、取消后顺延、确认、超时顺延下一位、部分释放、资格失效
SELECT t.at(0, '08:00');

-- 加入候补的条件与排队位置
DO $$
DECLARE r1 bigint; w1 bigint; w2 bigint; w3 bigint; v_off bigint;
BEGIN
    r1 := t.book('24310101', 'ATC-EM-0001', 1, '10:00', '12:00');
    w1 := sp_join_waitlist(t.uid('24310102'), t.dev('ATC-EM-0001'), t.ts(1, '10:00'), t.ts(1, '12:00'), '候补一');
    w2 := sp_join_waitlist(t.uid('T1004'), t.dev('ATC-EM-0001'), t.ts(1, '10:00'), t.ts(1, '12:00'), '候补二');
    w3 := sp_join_waitlist(t.uid('T1001'), t.dev('ATC-EM-0001'), t.ts(1, '11:00'), t.ts(1, '12:00'), '候补三');
    PERFORM t.eq(fn_waitlist_position(w1), 1, '第一位候补排第 1');
    PERFORM t.eq(fn_waitlist_position(w2), 2, '第二位候补排第 2');
    PERFORM t.eq(fn_waitlist_position(w3), 3, '时段部分重叠的也算在队列里');

    PERFORM t.throws(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)', t.uid('24310102'), t.dev('ATC-EM-0001'),
                            t.ts(1, '14:00'), t.ts(1, '15:00'), '空闲'), 'LR409', '空闲时段不能候补', '直接预约');
    PERFORM t.throws(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)', t.uid('24310101'), t.dev('ATC-EM-0001'),
                            t.ts(1, '10:00'), t.ts(1, '12:00'), '自己'), 'LR409', '不能候补自己占着的时段', '你已预约');
    PERFORM t.throws(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)', t.uid('24310102'), t.dev('ATC-EM-0001'),
                            t.ts(1, '10:30'), t.ts(1, '11:30'), '重复'), 'LR409', '不能重复候补重叠时段', '已在');
    PERFORM t.throws(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)', t.uid('24310103'), t.dev('ATC-EM-0001'),
                            t.ts(1, '10:00'), t.ts(1, '12:00'), '无资质'), 'LR403', '没有资质不能候补');

    -- 预约人取消：排第一的转成"候补待确认"预约，确认时限 30 分钟
    PERFORM t.at(0, '09:00');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r1);
    SELECT res_id INTO v_off FROM reservation WHERE wait_id = w1;
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = v_off), 'offered'::res_status, '取消后第一位候补拿到名额');
    PERFORM t.eq((SELECT offer_expires_at FROM reservation WHERE res_id = v_off), t.ts(0, '09:30'), '确认时限 30 分钟');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w1), 'offered'::wait_status, '候补记录变为已到名额');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w2), 'waiting'::wait_status, '第二位继续排队');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w3), 'waiting'::wait_status, '重叠的第三位继续排队');
    PERFORM t.ok(EXISTS (SELECT 1 FROM notification WHERE user_id = t.uid('24310102') AND kind = 'offer'), '候补者收到名额通知');
    PERFORM t.throws(format('SELECT sp_cancel_waitlist(%s, %s)', t.uid('24310102'), w1), 'LR409',
                     '已到名额的候补不能在候补列表里取消');
    PERFORM t.throws(format('SELECT sp_accept_offer(%s, %s)', t.uid('T1004'), v_off), 'LR404', '不能确认别人的名额');

    PERFORM t.at(0, '09:10');
    PERFORM t.eq(sp_accept_offer(t.uid('24310102'), v_off), 'approved'::res_status, '确认后直接成为已确认预约');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w1), 'accepted'::wait_status, '候补记录标记已接受');
    PERFORM t.eq((SELECT string_agg(to_status::text, '>' ORDER BY log_id) FROM reservation_log WHERE res_id = v_off),
                 'offered>approved', '顺延预约的状态日志');
END $$;

-- 超时未确认：名额失效，顺延给下一位
DO $$
DECLARE r bigint; wa bigint; wb bigint; v_off bigint; v_j jsonb;
BEGIN
    PERFORM t.at(0, '09:30');
    r := t.book('24310101', 'ATC-EM-0001', 2, '10:00', '12:00');
    wa := sp_join_waitlist(t.uid('24310102'), t.dev('ATC-EM-0001'), t.ts(2, '10:00'), t.ts(2, '12:00'), '候补 A');
    wb := sp_join_waitlist(t.uid('T1004'), t.dev('ATC-EM-0001'), t.ts(2, '10:00'), t.ts(2, '12:00'), '候补 B');
    PERFORM t.at(0, '10:00');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wa), 'offered'::wait_status, 'A 拿到名额');
    PERFORM t.at(0, '10:29');
    v_j := sp_run_jobs();
    PERFORM t.eq((v_j ->> 'offer_expired')::int, 0, '时限内不失效');
    PERFORM t.at(0, '10:31');
    PERFORM t.throws(format('SELECT sp_accept_offer(%s, %s)', t.uid('24310102'),
                            (SELECT res_id FROM reservation WHERE wait_id = wa)), 'LR409', '超过时限不能再确认', '时限');
    v_j := sp_run_jobs();
    PERFORM t.eq((v_j ->> 'offer_expired')::int, 1, '定时任务使 A 的名额失效');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wa), 'expired'::wait_status, 'A 的候补失效');
    SELECT res_id INTO v_off FROM reservation WHERE wait_id = wb;
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = v_off), 'offered'::res_status, '名额顺延给 B');
    -- B 主动放弃：不记违规，候补记为 declined
    PERFORM sp_cancel_reservation(t.uid('T1004'), v_off);
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wb), 'declined'::wait_status, 'B 放弃名额');
    PERFORM t.eq((SELECT count(*) FROM violation WHERE res_id = v_off)::int, 0, '放弃候补名额不记违规');
END $$;

-- 部分释放：释放 9–12 点，候补 9–10 和 10–12 都能顺延，与它们重叠的 9–11 不能
DO $$
DECLARE r bigint; wa bigint; wb bigint; wc bigint;
BEGIN
    PERFORM t.at(0, '11:00');
    r := t.book('24310101', 'ATC-EM-0001', 3, '09:00', '12:00');
    wa := sp_join_waitlist(t.uid('T1001'), t.dev('ATC-EM-0001'), t.ts(3, '09:00'), t.ts(3, '10:00'), '9–10');
    wb := sp_join_waitlist(t.uid('T1004'), t.dev('ATC-EM-0001'), t.ts(3, '10:00'), t.ts(3, '12:00'), '10–12');
    wc := sp_join_waitlist(t.uid('24310102'), t.dev('ATC-EM-0001'), t.ts(3, '09:00'), t.ts(3, '11:00'), '9–11');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wa), 'offered'::wait_status, '9–10 顺延成功');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wb), 'offered'::wait_status, '10–12 顺延成功');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wc), 'waiting'::wait_status, '9–11 与已顺延的重叠，继续排队');
END $$;

-- 资格失效的候补者被跳过；提前签退释放剩余时段
DO $$
DECLARE r bigint; wa bigint; wb bigint;
BEGIN
    PERFORM t.at(0, '12:00');
    -- 种子数据里 24310105 的射线证按真实日期快到期，先延到测试时段之后，保证候补时资质有效
    UPDATE user_cert SET expires_at = t.ts(30, '00:00')
    WHERE user_id = t.uid('24310105') AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'XRAY');
    r := t.book('24310101', 'MSE-XRD-0001', 4, '13:00', '16:00');
    wa := sp_join_waitlist(t.uid('24310105'), t.dev('MSE-XRD-0001'), t.ts(4, '15:00'), t.ts(4, '16:00'), '资格会失效');
    wb := sp_join_waitlist(t.uid('24310102'), t.dev('MSE-XRD-0001'), t.ts(4, '15:00'), t.ts(4, '16:00'), '资格正常');
    -- 24310105 的射线证在候补期间被吊销
    UPDATE user_cert SET status = 'revoked'
    WHERE user_id = t.uid('24310105') AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'XRAY');
    PERFORM t.at(4, '13:00');
    PERFORM sp_check_in(t.uid('24310101'), r);
    PERFORM t.at(4, '14:10');
    PERFORM sp_check_out(t.uid('24310101'), r);
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wa), 'expired'::wait_status, '资质失效的候补被跳过并结束');
    PERFORM t.ok(EXISTS (SELECT 1 FROM notification WHERE user_id = t.uid('24310105') AND content LIKE '%资质%'),
                 '被跳过的人收到原因通知');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = wb), 'offered'::wait_status, '提前签退后剩余时段顺延给下一位');
END $$;

-- 候补上限、主动取消、过期
DO $$
DECLARE r bigint; w bigint; v_j jsonb;
BEGIN
    PERFORM t.at(0, '12:00');
    r := t.book('24310101', 'ATC-EM-0001', 7, '10:00', '12:00');
    -- T1004 已有 1 条排队中的候补（第 1 天）和 1 条已到名额的（第 3 天），再加 1 条到上限 3
    w := sp_join_waitlist(t.uid('T1004'), t.dev('ATC-EM-0001'), t.ts(7, '10:00'), t.ts(7, '11:00'), '第三条');
    PERFORM t.throws(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)', t.uid('T1004'), t.dev('ATC-EM-0001'),
                            t.ts(7, '11:00'), t.ts(7, '12:00'), '第四条'), 'LR409', '候补最多 3 条', '最多 3 条');
    PERFORM sp_cancel_waitlist(t.uid('T1004'), w);
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w), 'cancelled'::wait_status, '主动取消候补');
    PERFORM t.throws(format('SELECT sp_cancel_waitlist(%s, %s)', t.uid('24310102'), w), 'LR404', '不能取消别人的候补');
    w := sp_join_waitlist(t.uid('T1004'), t.dev('ATC-EM-0001'), t.ts(7, '11:00'), t.ts(7, '12:00'), '重新加入');
    PERFORM t.at(7, '11:00');
    v_j := sp_run_jobs();
    PERFORM t.ok((v_j ->> 'waitlist_expired')::int >= 1, '时段开始后仍在排队的候补自动结束');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w), 'expired'::wait_status, '该候补已结束');
END $$;

-- 管理员撤销一个候补名额：候补记录记为 cancelled（本人放弃才是 declined）
DO $$
DECLARE r bigint; w bigint; v_off bigint;
BEGIN
    PERFORM t.at(8, '08:00');
    r := t.book('24310102', 'ATC-EM-0001', 9, '10:00', '11:00');
    w := sp_join_waitlist(t.uid('24340402'), t.dev('ATC-EM-0001'), t.ts(9, '10:00'), t.ts(9, '11:00'), '候补');
    PERFORM sp_cancel_reservation(t.uid('24310102'), r);
    SELECT res_id INTO v_off FROM reservation WHERE wait_id = w;
    PERFORM sp_cancel_reservation(t.uid('lab_chen'), v_off, '设备临时借给校外检测');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id = w), 'cancelled'::wait_status, '管理员撤销后候补记为已取消');
END $$;

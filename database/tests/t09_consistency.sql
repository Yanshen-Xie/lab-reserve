-- 每组用保存点隔离数据，覆盖候补、交接与资质变更的交叉规则。
SAVEPOINT quota;
SELECT t.at(0, '08:00');
DO $$
DECLARE r bigint; w bigint; x bigint; k int;
BEGIN
    r := t.book('24310101', 'ATC-EM-0001', 1, '10:00', '12:00');
    FOR k IN 0..4 LOOP
        x := t.book('24310102', 'ATC-EM-0001', 2, (9+k)::text || ':00', (10+k)::text || ':00');
    END LOOP;
    w := sp_join_waitlist(t.uid('24310102'), t.dev('ATC-EM-0001'), t.ts(1,'10:00'), t.ts(1,'12:00'), '满额后候补');
    PERFORM sp_cancel_reservation(t.uid('24310101'), r);
    PERFORM t.eq((SELECT count(*)::int FROM reservation WHERE user_id=t.uid('24310102') AND status IN ('pending','offered','approved')), 5,
                 '满额候补递补保持五个预约上限');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id=w), 'waiting'::wait_status, '满额候补保留排队');
    PERFORM sp_cancel_reservation(t.uid('24310102'), x);
    PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id=w), 'offered'::wait_status, '配额释放后定时任务重试空闲候补');
    SELECT res_id INTO r FROM reservation WHERE wait_id=w;
    PERFORM sp_accept_offer(t.uid('24310102'), r);
    PERFORM t.eq((SELECT count(*)::int FROM reservation WHERE user_id=t.uid('24310102') AND status IN ('pending','offered','approved')), 5,
                 '确认候补继续满足预约上限');
END $$;
ROLLBACK TO quota;
RELEASE quota;

SAVEPOINT handover;
SELECT t.at(0,'08:00');
DO $$
DECLARE a bigint; b bigint;
BEGIN
    a := t.book('24310101','ATC-EM-0001',1,'10:00','11:00');
    b := t.book('24310102','ATC-EM-0001',1,'11:00','12:00');
    PERFORM t.at(1,'10:00'); PERFORM sp_check_in(t.uid('24310101'),a);
    PERFORM t.at(1,'10:45');
    PERFORM t.throws(format('SELECT sp_check_in(%s,%s)',t.uid('24310102'),b),'LR409','前人未签退时拒绝相邻预约提前签到','使用者');
    PERFORM t.throws(format('UPDATE reservation SET status=''in_use'',check_in_at=fn_now() WHERE res_id=%s',b),'23505',
                     '数据库唯一索引拒绝同设备两条使用中记录');
    PERFORM t.eq((SELECT count(*)::int FROM reservation WHERE device_id=t.dev('ATC-EM-0001') AND status='in_use'),1,'实际使用保持单人');
    PERFORM sp_check_out(t.uid('24310101'),a);
    PERFORM sp_check_in(t.uid('24310102'),b);
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id=b),'in_use'::res_status,'前人签退后正常交接');
END $$;
ROLLBACK TO handover;
RELEASE handover;

SAVEPOINT revoke_offer;
SELECT t.at(0,'08:00');
DO $$
DECLARE r bigint; wa bigint; wb bigint; c int := (SELECT cert_type_id FROM cert_type WHERE code='EM');
BEGIN
    r := t.book('24310101','ATC-EM-0001',1,'10:00','12:00');
    PERFORM t.throws(format('INSERT INTO violation(user_id,res_id,vio_type,points,description,created_at) VALUES(%s,%s,''NO_SHOW'',3,''不一致主体'',fn_now())',
                    t.uid('24310102'),r),'23503','复合外键保证关联违规的用户与预约人一致');
    wa := sp_join_waitlist(t.uid('24310102'),t.dev('ATC-EM-0001'),t.ts(1,'10:00'),t.ts(1,'12:00'),'第一位候补');
    wb := sp_join_waitlist(t.uid('T1004'),t.dev('ATC-EM-0001'),t.ts(1,'10:00'),t.ts(1,'12:00'),'第二位候补');
    PERFORM sp_cancel_reservation(t.uid('24310101'),r);
    PERFORM sp_revoke_cert(t.uid('lab_chen'),t.uid('24310102'),c,'复核吊销');
    PERFORM t.eq((SELECT status FROM reservation WHERE wait_id=wa),'revoked'::res_status,'吊销撤销已分配候补预约');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id=wa),'cancelled'::wait_status,'吊销同步关闭候补记录');
    PERFORM t.ok((SELECT closed_at IS NOT NULL FROM waitlist_entry WHERE wait_id=wa),'吊销候补填入结束时间');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id=wb),'offered'::wait_status,'释放名额递补下一位合格候补');
END $$;
ROLLBACK TO revoke_offer;
RELEASE revoke_offer;

SAVEPOINT pending_release;
SELECT t.at(0,'08:00');
DO $$
DECLARE r bigint; w bigint;
BEGIN
    r := t.book('T1001','ATC-EM-0002',1,'10:00','14:00');
    w := sp_join_waitlist(t.uid('24310104'),t.dev('ATC-EM-0002'),t.ts(1,'11:00'),t.ts(1,'13:00'),'未来子时段');
    PERFORM t.at(1,'10:01'); PERFORM sp_run_jobs();
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id=r),'expired'::res_status,'待审批超时失效');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id=w),'offered'::wait_status,'待审批超时后递补尚未开始的子时段');
    PERFORM t.eq((SELECT count(*)::int FROM reservation WHERE wait_id=w AND status='offered'),1,'未来子时段生成一条待确认名额');
    SELECT res_id INTO r FROM reservation WHERE wait_id=w;
    PERFORM t.eq(sp_accept_offer(t.uid('24310104'),r),'pending'::res_status,'需审批设备的候补确认后进入审批');
    PERFORM t.ok(EXISTS(SELECT 1 FROM notification WHERE res_id=r AND user_id=t.uid('lab_chen') AND kind='review'),
                 '候补确认后通知设备负责人审批');
END $$;
ROLLBACK TO pending_release;
RELEASE pending_release;

SAVEPOINT stale_application;
SELECT t.at(0,'08:00');
DO $$
DECLARE a int; b int; c int := (SELECT cert_type_id FROM cert_type WHERE code='EM');
BEGIN
    a := sp_apply_cert(t.uid('24310103'),c,2,12,90,'完成培训与考核，申请升级操作证');
    PERFORM sp_revoke_cert(t.uid('lab_chen'),t.uid('24310103'),c,'原操作证吊销');
    PERFORM t.eq((SELECT status FROM cert_application WHERE app_id=a),'withdrawn'::app_status,'吊销同步撤回旧待审核升级申请');
    PERFORM t.throws(format('SELECT sp_review_cert_app(%s,%s,true)',t.uid('lab_chen'),a),'LR409','吊销后的旧升级申请不能批准');
    PERFORM t.eq(fn_cert_level(t.uid('24310103'),c,fn_now()),0,'拒绝旧申请后证书仍无效');
    b := sp_apply_cert(t.uid('24310103'),c,1,12,90,'吊销后重新完成初级培训与考核');
    PERFORM sp_review_cert_app(t.uid('lab_chen'),b,true);
    PERFORM t.eq(fn_cert_level(t.uid('24310103'),c,fn_now()),1,'吊销后可正常从初级重新取得资格');
END $$;
ROLLBACK TO stale_application;
RELEASE stale_application;

SAVEPOINT changed_rules;
SELECT t.at(0,'08:00');
DO $$
DECLARE r bigint; w bigint; n int;
BEGIN
    r := t.book('24310101','ATC-EM-0001',1,'10:00','12:00');
    w := sp_join_waitlist(t.uid('24310102'),t.dev('ATC-EM-0001'),t.ts(1,'10:00'),t.ts(1,'12:00'),'规则将变更');
    UPDATE device_requirement SET min_level=3 WHERE device_id=t.dev('ATC-EM-0001')
        AND cert_type_id=(SELECT cert_type_id FROM cert_type WHERE code='EM');
    n := sp_revalidate_device(t.uid('lab_chen'),t.dev('ATC-EM-0001'));
    PERFORM t.eq(n,1,'提高资质要求后复核撤销一条预约');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id=r),'revoked'::res_status,'不合格旧预约被撤销');
    PERFORM t.eq((SELECT status FROM waitlist_entry WHERE wait_id=w),'expired'::wait_status,'不合格排队候补被关闭');
    PERFORM t.eq((SELECT count(*)::int FROM violation WHERE res_id=r),0,'规则变更撤销不记用户违规');
    PERFORM t.ok(EXISTS(SELECT 1 FROM notification WHERE res_id=r AND kind='revoked'),'规则变更通知预约人');
END $$;
ROLLBACK TO changed_rules;
RELEASE changed_rules;

SAVEPOINT checkin_eligibility;
SELECT t.at(0,'08:00');
DO $$
DECLARE r bigint;
BEGIN
    r := t.book('24310101','ATC-EM-0001',1,'10:00','12:00');
    UPDATE device_requirement SET min_level=3 WHERE device_id=t.dev('ATC-EM-0001')
        AND cert_type_id=(SELECT cert_type_id FROM cert_type WHERE code='EM');
    PERFORM t.at(1,'09:50');
    PERFORM t.throws(format('SELECT sp_check_in(%s,%s)',t.uid('24310101'),r),'LR403','签到再次核验现有操作证等级');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id=r),'approved'::res_status,'签到被拒绝时预约状态保持原值');
END $$;
ROLLBACK TO checkin_eligibility;
RELEASE checkin_eligibility;

SAVEPOINT cert_interval;
SELECT t.at(0,'08:00');
DO $$
DECLARE c int := (SELECT cert_type_id FROM cert_type WHERE code='EM');
BEGIN
    UPDATE user_cert SET expires_at=t.ts(1,'12:00')-interval '0.5 second'
    WHERE user_id=t.uid('24310101') AND cert_type_id=c;
    PERFORM t.throws(t.book_sql('24310101','ATC-EM-0001',1,'10:00','12:00'),'LR403','证书在结束前半秒到期也不能预约');
    UPDATE user_cert SET expires_at=t.ts(1,'12:00') WHERE user_id=t.uid('24310101') AND cert_type_id=c;
    PERFORM t.ok(t.book('24310101','ATC-EM-0001',1,'10:00','12:00')>0,'证书在左闭右开时段结束瞬间到期可以预约');
END $$;
ROLLBACK TO cert_interval;
RELEASE cert_interval;

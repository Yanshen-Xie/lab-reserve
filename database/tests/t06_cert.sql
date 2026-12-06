-- t06 操作资质：逐级申请、重复申请、审核规则、发证与有效期、撤回、吊销连带撤销预约
SELECT t.at(0, '08:00');

DO $$
DECLARE a int; a2 int; v_em int := (SELECT cert_type_id FROM cert_type WHERE code = 'EM');
BEGIN
    -- 24310103 持有电镜证 1 级
    PERFORM t.throws(format('SELECT sp_apply_cert(%s, %s, 3, 10, 90, %L)', t.uid('24310103'), v_em, '完成培训并多次独立操作'),
                     'LR409', '不能越级申请', '逐级');
    PERFORM t.throws(format('SELECT sp_apply_cert(%s, %s, 1, 10, 90, %L)', t.uid('24310103'), v_em, '完成培训并多次独立操作'),
                     'LR409', '已持有的等级不用再申请', '已持有');
    PERFORM t.throws(format('SELECT sp_apply_cert(%s, %s, 4, 10, 90, %L)', t.uid('24310103'), v_em, '完成培训并多次独立操作'),
                     'LR400', '等级超过上限', '1 到 3 级');
    PERFORM t.throws(format('SELECT sp_apply_cert(%s, %s, 2, 10, 90, %L)', t.uid('24310103'), v_em, '太短'),
                     'LR400', '说明太短', '10 个字');
    a := sp_apply_cert(t.uid('24310103'), v_em, 2, 16, 86.5, '参加电镜中心两期培训，独立完成 20 余次测试');
    PERFORM t.throws(format('SELECT sp_apply_cert(%s, %s, 2, 10, 90, %L)', t.uid('24310103'), v_em, '完成培训并多次独立操作'),
                     'LR409', '同类证只能有一份待审核申请', '待审核');

    PERFORM t.throws(format('SELECT sp_review_cert_app(%s, %s, true)', t.uid('24310101'), a), 'LR403', '学生不能审核');
    PERFORM t.throws(format('SELECT sp_review_cert_app(%s, %s, false)', t.uid('lab_chen'), a), 'LR400', '驳回必须写理由');
    PERFORM t.throws(t.book_sql('24310103', 'ATC-EM-0001', 1, '10:00', '11:00'), 'LR403', '审核通过前仍不能用场发射电镜');
    PERFORM t.at(0, '10:00');
    PERFORM sp_review_cert_app(t.uid('lab_chen'), a, true, '考核合格');
    PERFORM t.eq((SELECT level FROM user_cert WHERE user_id = t.uid('24310103') AND cert_type_id = v_em), 2::smallint,
                 '通过后证书升到 2 级');
    PERFORM t.eq((SELECT expires_at FROM user_cert WHERE user_id = t.uid('24310103') AND cert_type_id = v_em),
                 t.ts(0, '10:00') + interval '24 months', '有效期从审核通过起算 24 个月');
    PERFORM t.ok(t.book('24310103', 'ATC-EM-0001', 1, '10:00', '11:00') > 0, '升级后可以预约场发射电镜');
    PERFORM t.throws(format('SELECT sp_review_cert_app(%s, %s, true)', t.uid('lab_chen'), a), 'LR409', '不能重复审核');

    -- 考核不及格不能通过
    a2 := sp_apply_cert(t.uid('24330305'), (SELECT cert_type_id FROM cert_type WHERE code = 'BIO'), 1, 8, 52,
                        '完成线上课程，现场考核一次');
    PERFORM t.throws(format('SELECT sp_review_cert_app(%s, %s, true)', t.uid('lab_li'), a2), 'LR409', '不及格不能通过', '60');
    PERFORM sp_review_cert_app(t.uid('lab_li'), a2, false, '实操考核未达标，请参加下一期培训');
    PERFORM t.eq((SELECT status FROM cert_application WHERE app_id = a2), 'rejected'::app_status, '驳回不及格的申请');
    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM user_cert WHERE user_id = t.uid('24330305')
                             AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'BIO')), '驳回不发证');
    PERFORM t.ok(EXISTS (SELECT 1 FROM notification WHERE user_id = t.uid('24330305') AND kind = 'cert'), '申请人收到结果通知');

    -- 撤回
    a2 := sp_apply_cert(t.uid('24330305'), (SELECT cert_type_id FROM cert_type WHERE code = 'BIO'), 1, 12, 88,
                        '补考已通过，附补考成绩单');
    PERFORM t.throws(format('SELECT sp_withdraw_cert_app(%s, %s)', t.uid('24310103'), a2), 'LR404', '不能撤回别人的申请');
    PERFORM sp_withdraw_cert_app(t.uid('24330305'), a2);
    PERFORM t.eq((SELECT status FROM cert_application WHERE app_id = a2), 'withdrawn'::app_status, '撤回申请');
    PERFORM t.throws(format('SELECT sp_review_cert_app(%s, %s, true)', t.uid('lab_li'), a2), 'LR409', '撤回后不能审核');
    PERFORM t.ok(sp_apply_cert(t.uid('24330305'), (SELECT cert_type_id FROM cert_type WHERE code = 'BIO'), 1, 12, 88,
                               '补考已通过，附补考成绩单') > 0, '撤回后可以重新申请');
END $$;

-- 管理员不能审核自己的申请
DO $$
DECLARE a int;
BEGIN
    a := sp_apply_cert(t.uid('lab_chen'), (SELECT cert_type_id FROM cert_type WHERE code = 'SAFE'), 1, 4, 95,
                       '管理员本人参加年度安全培训');
    PERFORM t.throws(format('SELECT sp_review_cert_app(%s, %s, true)', t.uid('lab_chen'), a), 'LR403', '不能审核自己的申请');
    PERFORM sp_review_cert_app(t.uid('lab_wang'), a, true, '同意');
    PERFORM t.ok(fn_cert_level(t.uid('lab_chen'), (SELECT cert_type_id FROM cert_type WHERE code = 'SAFE'), fn_now()) = 1,
                 '由其他管理员审核通过');
END $$;

-- 吊销：连带撤销依赖这张证的未开始预约，不影响其他预约
DO $$
DECLARE r1 bigint; r2 bigint; n int;
BEGIN
    PERFORM t.at(0, '11:00');
    r1 := t.book('24310101', 'ATC-EM-0001', 2, '10:00', '11:00');
    r2 := t.book('24310101', 'MSE-TA-0001', 2, '10:00', '11:00');
    PERFORM t.throws(format('SELECT sp_revoke_cert(%s, %s, %s, %L)', t.uid('24310102'), t.uid('24310101'),
                            (SELECT cert_type_id FROM cert_type WHERE code = 'EM'), '测试'), 'LR403', '学生不能吊销证书');
    n := sp_revoke_cert(t.uid('lab_chen'), t.uid('24310101'), (SELECT cert_type_id FROM cert_type WHERE code = 'EM'),
                        '违规操作导致电子枪污染');
    PERFORM t.eq(n, 1, '撤销 1 个依赖电镜证的预约');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r1), 'revoked'::res_status, '电镜预约被撤销');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r2), 'approved'::res_status, '热分析预约不受影响');
    PERFORM t.throws(t.book_sql('24310101', 'ATC-EM-0001', 3, '10:00', '11:00'), 'LR403', '吊销后不能再预约电镜');
    PERFORM t.throws(format('SELECT sp_revoke_cert(%s, %s, %s, %L)', t.uid('lab_chen'), t.uid('24310101'),
                            (SELECT cert_type_id FROM cert_type WHERE code = 'EM'), '再吊销'), 'LR404', '不能重复吊销');
END $$;

-- 续期：证书过期（未吊销）的可以按原等级重新申请；被吊销的要从 1 级开始
DO $$
DECLARE v_em int := (SELECT cert_type_id FROM cert_type WHERE code = 'EM');
BEGIN
    PERFORM t.at(0, '12:00');
    -- 24340404 的电镜证 1 级已过期
    PERFORM t.ok(sp_apply_cert(t.uid('24340404'), v_em, 1, 6, 88, '证书到期，参加复训后申请续期') > 0, '过期证书可以按原等级续期');
    -- 24310101 的电镜证 2 级上面已被吊销
    PERFORM t.throws(format('SELECT sp_apply_cert(%s, %s, 2, 10, 90, %L)', t.uid('24310101'), v_em, '吊销后想直接恢复二级'),
                     'LR409', '吊销后不能直接申请原等级', '逐级');
    PERFORM t.ok(sp_apply_cert(t.uid('24310101'), v_em, 1, 10, 90, '吊销后重新参加初级培训') > 0, '吊销后可以从 1 级重新申请');
END $$;

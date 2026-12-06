-- t02 下单规则：时段合法性、开放时间、资质、暂停、上限、冲突
-- 第 0 天是周一。场发射扫描电镜 ATC-EM-0001：步长 30、最短 60、最长 240 分钟，最多提前 14 天，
-- 工作日 08:00–22:00、周六 09:00–17:00、周日不开放；要求安全准入证 1 级 + 电镜证 2 级。
SELECT t.at(0, '08:00');

DO $$
DECLARE r bigint;
BEGIN
    r := t.book('24310101', 'ATC-EM-0001', 0, '10:00', '12:00');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'approved'::res_status, '无需审批的设备直接确认');
    PERFORM t.eq((SELECT note FROM reservation_log WHERE res_id = r), '提交预约，自动确认', '创建时写入状态日志');
    PERFORM t.eq((SELECT changed_by FROM reservation_log WHERE res_id = r), t.uid('24310101'), '日志记录操作人');
END $$;

-- 冲突与相邻
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '11:00', '13:00'), 'LR409', '与已有预约重叠被拒绝', '已被占用');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '09:00', '12:30'), 'LR409', '完全覆盖已有预约被拒绝', '已被占用');
SELECT t.ok(t.book('24310102', 'ATC-EM-0001', 0, '12:00', '13:00') > 0, '紧接在已有预约之后可以预约');

-- 时段合法性
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '14:00', '14:30'), 'LR400', '短于最短时长', '时长');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '14:00', '19:00'), 'LR400', '长于最长时长', '时长');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '14:15', '15:15'), 'LR400', '开始时间没有按步长对齐', '对齐');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '15:00', '14:00'), 'LR400', '结束早于开始', '晚于开始');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 0, '07:00', '07:30'), 'LR400', '不能预约过去的时段', '将来');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 1, '07:00', '08:00'), 'LR400', '开门前不可预约', '开放时间');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 1, '21:00', '23:00'), 'LR400', '关门后不可预约', '开放时间');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 6, '10:00', '11:00'), 'LR400', '周日不开放', '开放时间');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 5, '08:00', '09:00'), 'LR400', '周六 9 点才开门', '开放时间');
SELECT t.ok(t.book('24310102', 'ATC-EM-0001', 5, '15:00', '17:00') > 0, '周六 15–17 点在开放时间内');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 15, '10:00', '11:00'), 'LR400', '超过最多提前天数', '提前');
SELECT t.throws(t.book_sql('24310102', 'ATC-EM-0001', 1, '10:00', '11:00', '   '), 'LR400', '用途不能为空', '用途');
SELECT t.throws(format('SELECT sp_create_reservation(%s, 9999, %L, %L, %L)', t.uid('24310102'),
                       t.ts(1, '10:00'), t.ts(1, '11:00'), '测试'), 'LR404', '设备不存在');
-- 核磁 24:00 关门：23:00–24:00 可约，跨过午夜不行
SELECT t.ok(t.book('24320201', 'ATC-NMR-0001', 0, '23:00', '24:00') > 0, '核磁可以预约到 24:00');
SELECT t.throws(format('SELECT sp_create_reservation(%s, %s, %L, %L, %L)', t.uid('24320201'), t.dev('ATC-NMR-0001'),
                       t.ts(1, '23:30'), t.ts(2, '00:30'), '跨夜'), 'LR400', '不能跨过午夜', '开放时间');

-- 资质
SELECT t.throws(t.book_sql('24310103', 'ATC-EM-0001', 1, '10:00', '11:00'), 'LR403', '电镜证等级不够', '电子显微镜操作证（需 2 级，当前 1 级）');
SELECT t.throws(t.book_sql('24330305', 'ATC-EM-0001', 1, '10:00', '11:00'), 'LR403', '没有电镜证', '当前 0 级');
SELECT t.throws(t.book_sql('24340404', 'ATC-EM-0003', 1, '10:00', '11:00'), 'LR403', '电镜证已过期按 0 级算', '当前 0 级');
-- 资质要覆盖整个使用时段：把 24310105 的射线证到期时间设在第 1 天 12:00
UPDATE user_cert SET expires_at = t.ts(1, '12:00')
WHERE user_id = t.uid('24310105') AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'XRAY');
SELECT t.ok(t.book('24310105', 'MSE-XRD-0001', 1, '10:00', '11:00') > 0, '到期前结束的时段可以预约');
SELECT t.throws(t.book_sql('24310105', 'MSE-XRD-0001', 1, '11:30', '12:30'), 'LR403', '使用途中证书到期不能预约', '射线安全操作证');
SELECT t.throws(t.book_sql('24310105', 'MSE-XRD-0001', 2, '10:00', '11:00'), 'LR403', '证书到期后不能预约', '射线安全操作证');
DO $$
BEGIN
    UPDATE user_cert SET status = 'revoked'
    WHERE user_id = t.uid('24310102') AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'SAFE');
    PERFORM t.throws(t.book_sql('24310102', 'MSE-TA-0001', 1, '10:00', '11:00'), 'LR403', '被吊销的证书不算数', '实验室安全准入证');
    UPDATE user_cert SET status = 'valid'
    WHERE user_id = t.uid('24310102') AND cert_type_id = (SELECT cert_type_id FROM cert_type WHERE code = 'SAFE');
END $$;

-- 需审批的设备进入待审批，并通知该实验室负责人
DO $$
DECLARE r bigint;
BEGIN
    r := sp_create_reservation(t.uid('24310104'), t.dev('ATC-EM-0002'), t.ts(1, '09:00'), t.ts(1, '11:00'), '高分辨成像');
    PERFORM t.eq((SELECT status FROM reservation WHERE res_id = r), 'pending'::res_status, '透射电镜预约进入待审批');
    PERFORM t.eq((SELECT count(*) FROM notification WHERE user_id = t.uid('lab_chen') AND res_id = r)::int, 1, '负责人收到审批通知');
    PERFORM t.eq((SELECT count(*) FROM notification WHERE user_id = t.uid('lab_wang') AND res_id = r)::int, 0, '其他管理员不收到通知');
END $$;

-- 同时生效的预约数上限（5 个）
DO $$
BEGIN
    -- 24310101 已有 1 个（第 0 天 10–12 点），再约 4 个
    PERFORM t.book('24310101', 'MSE-TA-0001', 1, '08:00', '09:00');
    PERFORM t.book('24310101', 'MSE-TA-0001', 1, '10:00', '11:00');
    PERFORM t.book('24310101', 'MSE-XRD-0001', 2, '10:00', '11:00');
    PERFORM t.book('24310101', 'ATC-EM-0003', 2, '10:00', '11:00');
    PERFORM t.throws(t.book_sql('24310101', 'ATC-EM-0003', 3, '10:00', '11:00'), 'LR409', '第 6 个生效预约被拒绝', '最多 5 个');
    -- 已经结束的预约不算在上限里（第 0 天 10–12 点那个在 12:30 已结束）
    PERFORM t.at(0, '12:30');
    PERFORM t.ok(t.book('24310101', 'ATC-EM-0003', 3, '10:00', '11:00') > 0, '已结束的预约不计入上限');
    PERFORM t.throws(t.book_sql('24310101', 'ATC-EM-0003', 3, '14:00', '15:00'), 'LR409', '再约一个又到上限', '最多 5 个');
END $$;

-- 设备状态与停机
DO $$
BEGIN
    PERFORM t.at(0, '13:00');
    PERFORM sp_set_device_status(t.uid('lab_chen'), t.dev('ATC-SPM-0001'), 'maintenance', '更换探针');
    PERFORM t.throws(t.book_sql('24310102', 'ATC-SPM-0001', 1, '10:00', '11:00'), 'LR409', '维护中的设备不能预约', '维护');
    PERFORM sp_add_downtime(t.uid('lab_chen'), t.dev('MSE-XRD-0001'), t.ts(3, '09:00'), t.ts(3, '17:00'), '年度保养');
    PERFORM t.throws(t.book_sql('24310102', 'MSE-XRD-0001', 3, '16:00', '17:00'), 'LR409', '停机时段内不能预约', '停机');
    PERFORM t.ok(t.book('24310102', 'MSE-XRD-0001', 3, '17:00', '18:00') > 0, '停机结束后可以预约');
END $$;

-- 暂停期、停用账号
DO $$
BEGIN
    INSERT INTO user_suspension (user_id, period, reason, created_at)
    VALUES (t.uid('24320201'), tstzrange(fn_now(), fn_now() + interval '3 days'), '测试暂停', fn_now());
    PERFORM t.throws(t.book_sql('24320201', 'ATC-IR-0001', 4, '10:00', '11:00'), 'LR403', '暂停期内不能预约', '暂停');
    UPDATE app_user SET is_active = false WHERE account = '24320202';
    PERFORM t.throws(t.book_sql('24320202', 'ATC-IR-0001', 4, '10:00', '11:00'), 'LR401', '停用的账号不能预约');
END $$;

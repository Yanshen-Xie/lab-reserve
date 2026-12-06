-- t01 完整性约束：CHECK、唯一、外键、排他约束、跨表触发器
SELECT t.at(0, '08:00');

-- 用户
SELECT t.throws($$INSERT INTO app_user (account, name, role, dept_id, password_hash)
                  VALUES ('a b', '空格账号', 'student', 1, 'x')$$, '23514', '账号只能是字母数字下划线');
SELECT t.throws($$INSERT INTO app_user (account, name, role, dept_id, email, password_hash)
                  VALUES ('u_mail', '邮箱错误', 'student', 1, 'not-an-email', 'x')$$, '23514', '邮箱格式检查');
SELECT t.throws($$INSERT INTO app_user (account, name, role, dept_id, password_hash)
                  VALUES ('24310101', '重复学号', 'student', 1, 'x')$$, '23505', '学号唯一');
SELECT t.throws($$INSERT INTO app_user (account, name, role, dept_id, password_hash)
                  VALUES ('u_dept', '院系不存在', 'student', 999, 'x')$$, '23503', '院系外键');

-- 设备
SELECT t.throws($$INSERT INTO device (asset_no, name, model, manufacturer, category_id, lab_id,
                  min_slot_min, max_slot_min, purchase_value, purchase_date)
                  VALUES ('X-1', '测试', 'M', 'F', 1, 1, 120, 60, 1, '2020-01-01')$$, '23514', '最短时长不能大于最长时长');
SELECT t.throws($$INSERT INTO device (asset_no, name, model, manufacturer, category_id, lab_id,
                  slot_step_min, min_slot_min, max_slot_min, purchase_value, purchase_date)
                  VALUES ('X-2', '测试', 'M', 'F', 1, 1, 60, 90, 180, 1, '2020-01-01')$$, '23514', '时长必须是步长的整数倍');
SELECT t.throws($$INSERT INTO device_open_hours VALUES (1, 1, '10:00', '11:00')$$, '23505', '一天只能一个开放时段（主键）');
SELECT t.throws($$INSERT INTO device_open_hours VALUES (1, 7, '18:00', '09:00')$$, '23514', '开门时间早于关门时间');
SELECT t.throws($$INSERT INTO device_open_hours VALUES (1, 8, '08:00', '09:00')$$, '23514', '星期取值 1–7');
SELECT t.throws(format($$INSERT INTO device_param VALUES (%s, '加速电压', '1', 'kV', 9)$$, t.dev('ATC-EM-0001')), '23505', '同一设备参数名唯一');

-- 实验室负责人角色、管理员降级保护
SELECT t.throws(format($$INSERT INTO lab (name, building, room, dept_id, manager_id)
                         VALUES ('新实验室', '新楼', '101', 1, %s)$$, t.uid('24310101')),
                'LR400', '实验室负责人必须是管理员');
SELECT t.throws(format($$UPDATE app_user SET role = 'teacher' WHERE user_id = %s$$, t.uid('lab_chen')),
                'LR409', '仍负责实验室的管理员不能降级');

-- 证书等级上限（三张表共用一个触发器）
SELECT t.throws(format($$INSERT INTO device_requirement VALUES (%s, %s, 2)$$,
                       t.dev('MSE-TA-0001'), (SELECT cert_type_id FROM cert_type WHERE code = 'SAFE')),
                'LR400', '设备要求等级不能超过证书最高级');
SELECT t.throws(format($$UPDATE user_cert SET level = 4 WHERE user_id = %s AND cert_type_id = %s$$,
                       t.uid('24310101'), (SELECT cert_type_id FROM cert_type WHERE code = 'EM')),
                'LR400', '持证等级不能超过证书最高级');

-- 预约时段的排他约束（直接写表也绕不过去）
DO $$
DECLARE r1 bigint;
BEGIN
    INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
    VALUES (t.dev('ATC-EM-0001'), t.uid('24310101'), tstzrange(t.ts(1, '10:00'), t.ts(1, '12:00')), '直接写表', 'approved', fn_now(), fn_now())
    RETURNING res_id INTO r1;
    PERFORM t.throws(format($q$INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
        VALUES (%s, %s, tstzrange(%L, %L), '重叠', 'pending', fn_now(), fn_now())$q$,
        t.dev('ATC-EM-0001'), t.uid('24310102'), t.ts(1, '11:00'), t.ts(1, '13:00')), '23P01', '排他约束：重叠时段不能同时占用');
    -- 半开区间：上一段的结束时刻可以是下一段的开始时刻
    INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
    VALUES (t.dev('ATC-EM-0001'), t.uid('24310102'), tstzrange(t.ts(1, '12:00'), t.ts(1, '13:00')), '相邻', 'approved', fn_now(), fn_now());
    PERFORM t.ok(true, '首尾相接的时段可以同时存在');
    -- 不同设备的相同时段互不影响
    INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
    VALUES (t.dev('ATC-EM-0003'), t.uid('24310102'), tstzrange(t.ts(1, '10:00'), t.ts(1, '12:00')), '另一台', 'approved', fn_now(), fn_now());
    PERFORM t.ok(true, '不同设备的同一时段可以同时预约');
    -- 取消后释放：被取消的预约不再参与排他
    UPDATE reservation SET status = 'cancelled' WHERE res_id = r1;
    INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
    VALUES (t.dev('ATC-EM-0001'), t.uid('T1001'), tstzrange(t.ts(1, '10:00'), t.ts(1, '12:00')), '取消后重约', 'approved', fn_now(), fn_now());
    PERFORM t.ok(true, '取消的预约不再占用时段');
END $$;

SELECT t.throws(format($$INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
                         VALUES (%s, %s, tstzrange(%L, %L, '[]'), '闭区间', 'approved', fn_now(), fn_now())$$,
                       t.dev('ATC-EM-0003'), t.uid('24310101'), t.ts(2, '10:00'), t.ts(2, '11:00')),
                '23514', '预约时段必须是左闭右开区间');
SELECT t.throws(format($$INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
                         VALUES (%s, %s, tstzrange(%L, NULL), '无结束', 'approved', fn_now(), fn_now())$$,
                       t.dev('ATC-EM-0003'), t.uid('24310101'), t.ts(2, '10:00')),
                '23514', '预约时段必须有结束时间');
SELECT t.throws(format($$INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
                         VALUES (%s, %s, tstzrange(%L, %L), '   ', 'approved', fn_now(), fn_now())$$,
                       t.dev('ATC-EM-0003'), t.uid('24310101'), t.ts(2, '10:00'), t.ts(2, '11:00')),
                '23514', '用途不能为空白');
SELECT t.throws(format($$INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
                         VALUES (%s, %s, tstzrange(%L, %L), '初始状态', 'completed', fn_now(), fn_now())$$,
                       t.dev('ATC-EM-0003'), t.uid('24310101'), t.ts(2, '10:00'), t.ts(2, '11:00')),
                'LR409', '新预约不能直接是已完成状态');

-- 停机时段、候补、暂停期的排他约束
DO $$
BEGIN
    INSERT INTO device_downtime (device_id, period, reason, created_by)
    VALUES (t.dev('MSE-XRD-0001'), tstzrange(t.ts(3, '09:00'), t.ts(3, '12:00')), '保养', t.uid('lab_chen'));
    PERFORM t.throws(format($q$INSERT INTO device_downtime (device_id, period, reason, created_by)
        VALUES (%s, tstzrange(%L, %L), '重叠保养', %s)$q$, t.dev('MSE-XRD-0001'), t.ts(3, '11:00'), t.ts(3, '13:00'),
        t.uid('lab_chen')), '23P01', '同一设备的停机时段不能重叠');

    INSERT INTO waitlist_entry (device_id, user_id, period, purpose, created_at)
    VALUES (t.dev('ATC-EM-0001'), t.uid('24310102'), tstzrange(t.ts(4, '10:00'), t.ts(4, '12:00')), '候补', fn_now());
    PERFORM t.throws(format($q$INSERT INTO waitlist_entry (device_id, user_id, period, purpose, created_at)
        VALUES (%s, %s, tstzrange(%L, %L), '重复候补', fn_now())$q$, t.dev('ATC-EM-0001'), t.uid('24310102'),
        t.ts(4, '11:00'), t.ts(4, '13:00')), '23P01', '同一人同一设备的候补时段不能重叠');

    PERFORM t.throws(format($q$INSERT INTO waitlist_entry (device_id, user_id, period, purpose, status, created_at)
        VALUES (%s, %s, tstzrange(%L, %L), '已结束却无结束时间', 'expired', fn_now())$q$, t.dev('ATC-EM-0001'),
        t.uid('T1001'), t.ts(4, '11:00'), t.ts(4, '13:00')), '23514', '已结束的候补必须有结束时间');
END $$;

-- 资质申请：审核过的必须有审核人，审核人不能是申请人
SELECT t.throws(format($$INSERT INTO cert_application (user_id, cert_type_id, target_level, training_hours, exam_score, statement, status)
                         VALUES (%s, 1, 1, 8, 90, '说明', 'approved')$$, t.uid('24330305')),
                '23514', '已通过的申请必须有审核人和审核时间');
SELECT t.throws(format($$INSERT INTO cert_application (user_id, cert_type_id, target_level, training_hours, exam_score, statement)
                         VALUES (%s, 1, 1, 8, 101, '说明')$$, t.uid('24330305')),
                '23514', '考核成绩在 0–100 之间');

-- 违规：同一预约同类违规唯一
DO $$
DECLARE r bigint;
BEGIN
    SELECT res_id INTO r FROM reservation WHERE purpose = '相邻';
    INSERT INTO violation (user_id, res_id, vio_type, points, description, created_at)
    VALUES (t.uid('24310102'), r, 'RULE', 3, '第一次', fn_now());
    PERFORM t.throws(format($q$INSERT INTO violation (user_id, res_id, vio_type, points, description, created_at)
        VALUES (%s, %s, 'RULE', 3, '第二次', fn_now())$q$, t.uid('24310102'), r), '23505', '同一预约同类违规只记一次');
    PERFORM t.throws(format($q$INSERT INTO violation (user_id, res_id, vio_type, points, description, created_at)
        VALUES (%s, %s, 'OVERTIME', 30, '分数过大', fn_now())$q$, t.uid('24310102'), r), '23514', '违规分在 1–20 之间');
END $$;

-- =====================================================================
-- 08_simulate_history.sql：模拟最近 6 周的使用历史
-- 做法：把 app.fake_now 从 6 周前开始每次拨快 15 分钟，在每个时刻调用真实的业务过程
-- （下单、候补、审批、签到、签退、取消、定时任务、申诉、资质申请、设备故障与维护），
-- 所以演示数据里的状态、日志、违规、暂停、统计都是业务规则真实产生的，不是手工插入。
-- 用固定随机种子，重复执行结果一致（相对于执行当天）。
-- =====================================================================

-- 只吞掉业务错误（LR 开头的 SQLSTATE），其他错误照常抛出，避免掩盖程序缺陷
CREATE OR REPLACE FUNCTION pg_temp.sim_try(q text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE q;
    RETURN true;
EXCEPTION WHEN OTHERS THEN
    IF left(SQLSTATE, 2) = 'LR' THEN
        RETURN false;
    END IF;
    RAISE;
END $$;

DO $$
DECLARE
    tz        text := fn_tz();
    v_start   timestamptz := date_trunc('day', now() AT TIME ZONE fn_tz()) AT TIME ZONE fn_tz() - interval '42 days';
    v_end     timestamptz := date_trunc('hour', now())
                             + floor(extract(minute FROM now()) / 15) * interval '15 minutes';
    t         timestamptz;
    v_local   timestamp;
    v_hour    int;
    v_min     int;
    r         reservation;
    rec       record;
    v_dev     device;
    v_day     date;
    v_open    time;
    v_close   time;
    v_len     int;
    v_slots   int;
    v_s       timestamptz;
    v_ok      boolean;
    v_bad     int[];
    v_admins  int[];
    v_purpose text;
    v_purposes text[] := ARRAY['纳米颗粒形貌表征', '薄膜截面厚度测量', '催化剂物相分析', '合成产物结构确认',
                               '细胞凋亡检测', '荧光标记细胞成像', '药物中间体纯度测定', '土壤样品元素分析',
                               '聚合物热稳定性测试', '二维材料缺陷表征', '晶体结构解析', '毕业论文补充数据',
                               '课题组月度送样', '对照组重复实验', '新合成配体表征', '金属有机框架表征'];
    v_score   numeric;
    v_wd1     date;   -- 明天起的第一个工作日
    v_wd2     date;   -- 再往后一个工作日
    n_iter    int;
    i         int;
BEGIN
    PERFORM setseed(0.2026);
    -- 三名"爽约较多"的学生，用来产生违规累计和暂停的真实案例
    SELECT array_agg(user_id) INTO v_bad FROM app_user WHERE account IN ('24310103', '24320204', '24340405');
    SELECT array_agg(user_id) INTO v_admins FROM app_user WHERE role = 'lab_admin';

    -- 用户与其有资质使用的设备，带热门程度权重
    CREATE TEMP TABLE sim_pair ON COMMIT DROP AS
    SELECT u.user_id, d.device_id,
           CASE d.asset_no WHEN 'ATC-EM-0001' THEN 3.0 WHEN 'ATC-NMR-0001' THEN 3.0 WHEN 'MSE-XRD-0001' THEN 2.5
                           WHEN 'LIFE-CLSM-0001' THEN 2.0 WHEN 'LIFE-FCM-0001' THEN 2.0 WHEN 'ATC-LC-0001' THEN 2.0
                           ELSE 1.0 END AS w
    FROM app_user u CROSS JOIN device d
    WHERE u.role IN ('student', 'teacher')
      AND NOT EXISTS (SELECT 1 FROM fn_missing_certs(u.user_id, d.device_id, v_start));

    t := v_start;
    WHILE t <= v_end LOOP
        PERFORM set_config('app.fake_now', t::text, true);
        v_local := t AT TIME ZONE tz;
        v_hour := extract(hour FROM v_local);
        v_min := extract(minute FROM v_local);

        PERFORM sp_run_jobs();

        -- 签退：大多数准时；res_id 能被 7 整除的提前半小时结束；能被 89 整除的超时半小时
        FOR r IN SELECT * FROM reservation WHERE status = 'in_use' ORDER BY res_id LOOP
            IF (r.res_id % 89 = 0 AND upper(r.period) + interval '30 minutes' <= t)
               OR (r.res_id % 89 <> 0 AND r.res_id % 7 = 0 AND upper(r.period) - interval '30 minutes' <= t
                   AND r.check_in_at + interval '30 minutes' <= t)
               OR (r.res_id % 89 <> 0 AND upper(r.period) <= t) THEN
                PERFORM pg_temp.sim_try(format('SELECT sp_check_out(%s, %s)', r.user_id, r.res_id));
                IF r.res_id % 151 = 0 THEN
                    PERFORM pg_temp.sim_try(format(
                        'SELECT sp_record_violation(%s, %s, %s, %L, NULL, %L)',
                        (SELECT l.manager_id FROM device d JOIN lab l ON l.lab_id = d.lab_id WHERE d.device_id = r.device_id),
                        r.user_id, r.res_id, 'RULE', '使用结束后未清理样品台'));
                END IF;
            END IF;
        END LOOP;

        -- 签到：开始前 15 分钟内签到；"爽约较多"的学生四次里有一次不来，其他人约 1% 不来
        FOR r IN SELECT * FROM reservation
                 WHERE status = 'approved' AND lower(period) > t AND lower(period) <= t + interval '15 minutes'
                 ORDER BY res_id LOOP
            CONTINUE WHEN (r.user_id = ANY (v_bad) AND r.res_id % 4 = 0) OR r.res_id % 101 = 0;
            PERFORM pg_temp.sim_try(format('SELECT sp_check_in(%s, %s)', r.user_id, r.res_id));
        END LOOP;

        -- 取消：约 6% 提前一天以上取消，约 1% 在开始前 1 小时内取消（记临近取消）
        FOR r IN SELECT * FROM reservation
                 WHERE status IN ('approved', 'pending') AND lower(period) > t
                   AND ((res_id % 17 = 0 AND lower(period) - interval '20 hours' <= t)
                        OR (res_id % 97 = 0 AND lower(period) - interval '1 hour' <= t))
                 ORDER BY res_id LOOP
            PERFORM pg_temp.sim_try(format('SELECT sp_cancel_reservation(%s, %s, %L)',
                                           r.user_id, r.res_id, '课题安排调整'));
        END LOOP;

        -- 候补名额：多数确认，部分放弃，部分不理会直到超时
        FOR r IN SELECT * FROM reservation WHERE status = 'offered' AND created_at < t ORDER BY res_id LOOP
            IF r.res_id % 6 = 0 THEN
                PERFORM pg_temp.sim_try(format('SELECT sp_cancel_reservation(%s, %s, %L)',
                                               r.user_id, r.res_id, '已另行安排'));
            ELSIF r.res_id % 6 <> 1 THEN
                PERFORM pg_temp.sim_try(format('SELECT sp_accept_offer(%s, %s)', r.user_id, r.res_id));
            END IF;
        END LOOP;

        -- 审批：管理员每天 9 点、14 点、17 点集中处理，约九分之一驳回
        IF v_min = 0 AND v_hour IN (9, 14, 17) THEN
            FOR rec IN SELECT x.res_id, l.manager_id FROM reservation x
                       JOIN device d ON d.device_id = x.device_id JOIN lab l ON l.lab_id = d.lab_id
                       WHERE x.status = 'pending' AND x.created_at <= t - interval '30 minutes'
                       ORDER BY x.res_id LOOP
                IF rec.res_id % 9 = 0 THEN
                    PERFORM pg_temp.sim_try(format('SELECT sp_review_reservation(%s, %s, false, %L)',
                                                   rec.manager_id, rec.res_id, '样品信息不完整，请补充后重新预约'));
                ELSE
                    PERFORM pg_temp.sim_try(format('SELECT sp_review_reservation(%s, %s, true, NULL)',
                                                   rec.manager_id, rec.res_id));
                END IF;
            END LOOP;
        END IF;

        -- 申诉：违规一天后，约三分之一的人提出申诉；管理员下午 4 点处理，一半通过
        IF v_min = 0 AND v_hour = 10 THEN
            FOR rec IN SELECT vio_id, user_id FROM violation
                       WHERE status = 'valid' AND appealed_at IS NULL AND vio_id % 3 = 0
                         AND created_at <= t - interval '1 day' AND created_at > t - interval '6 days' LOOP
                PERFORM pg_temp.sim_try(format('SELECT sp_appeal_violation(%s, %s, %L)', rec.user_id, rec.vio_id,
                    CASE WHEN rec.vio_id % 2 = 0 THEN '当天导师临时安排外出采样，来不及取消，已补交情况说明'
                         ELSE '签到终端当时无法识别校园卡，已在现场登记' END));
            END LOOP;
        END IF;
        IF v_min = 0 AND v_hour = 16 THEN
            FOR rec IN SELECT v.vio_id FROM violation v WHERE v.status = 'appealing'
                       AND v.appealed_at <= t - interval '4 hours' LOOP
                PERFORM pg_temp.sim_try(format('SELECT sp_handle_appeal(%s, %s, %L, %L)',
                    (SELECT user_id FROM app_user WHERE account = 'admin'), rec.vio_id, rec.vio_id % 2 = 0,
                    CASE WHEN rec.vio_id % 2 = 0 THEN '情况属实，撤销该记录' ELSE '未提供有效证明，维持原记录' END));
            END LOOP;
        END IF;

        -- 资质申请：每 3 天上午 10 点有一位用户申请升级；管理员审核两天前提交的申请
        IF v_min = 0 AND v_hour = 10 AND (extract(epoch FROM t - v_start) / 86400)::int % 3 = 1 THEN
            SELECT u.user_id, c.cert_type_id, fn_cert_level(u.user_id, c.cert_type_id, t) + 1 AS lvl INTO rec
            FROM app_user u CROSS JOIN cert_type c
            WHERE u.role = 'student' AND fn_cert_level(u.user_id, c.cert_type_id, t) < c.max_level
            ORDER BY random() LIMIT 1;
            v_score := round((55 + random() * 43)::numeric, 1);
            PERFORM pg_temp.sim_try(format('SELECT sp_apply_cert(%s, %s, %s, %s, %s, %L)',
                rec.user_id, rec.cert_type_id, rec.lvl, round((8 + random() * 24)::numeric, 1), v_score,
                '已完成平台组织的理论培训和上机实操，在导师指导下独立完成过多次测试。'));
        END IF;
        IF v_min = 0 AND v_hour = 15 THEN
            FOR rec IN SELECT app_id, exam_score FROM cert_application
                       WHERE status = 'pending' AND created_at <= t - interval '2 days' ORDER BY app_id LOOP
                PERFORM pg_temp.sim_try(format('SELECT sp_review_cert_app(%s, %s, %L, %L)',
                    v_admins[1 + rec.app_id % array_length(v_admins, 1)], rec.app_id, rec.exam_score >= 60,
                    CASE WHEN rec.exam_score >= 60 THEN '考核合格' ELSE '实操考核未达标，请参加下一期培训' END));
            END LOOP;
        END IF;

        -- 设备事件：拉曼光谱仪激光器故障 -> 维修 -> 恢复；X 射线衍射仪预先安排年度保养；原子力显微镜两天前进入维护
        IF t = v_start + interval '17 days 10 hours' THEN
            PERFORM sp_set_device_status((SELECT user_id FROM app_user WHERE account = 'lab_wang'),
                (SELECT device_id FROM device WHERE asset_no = 'ATC-RAM-0001'), 'fault', '532 nm 激光器输出功率异常');
        ELSIF t = v_start + interval '18 days 9 hours' THEN
            PERFORM sp_set_device_status((SELECT user_id FROM app_user WHERE account = 'lab_wang'),
                (SELECT device_id FROM device WHERE asset_no = 'ATC-RAM-0001'), 'maintenance', '厂家工程师上门更换激光器');
        ELSIF t = v_start + interval '21 days 17 hours' THEN
            PERFORM sp_set_device_status((SELECT user_id FROM app_user WHERE account = 'lab_wang'),
                (SELECT device_id FROM device WHERE asset_no = 'ATC-RAM-0001'), 'available', '维修完成，波长与强度校准通过');
        ELSIF t = v_start + interval '32 days 11 hours' THEN
            PERFORM sp_add_downtime((SELECT user_id FROM app_user WHERE account = 'lab_chen'),
                (SELECT device_id FROM device WHERE asset_no = 'MSE-XRD-0001'),
                (v_start + interval '44 days 9 hours'), (v_start + interval '44 days 17 hours'), 'X 射线管年度保养与角度校准');
        ELSIF t = v_start + interval '40 days 11 hours' THEN
            PERFORM sp_set_device_status((SELECT user_id FROM app_user WHERE account = 'lab_chen'),
                (SELECT device_id FROM device WHERE asset_no = 'ATC-SPM-0001'), 'maintenance', '更换扫描管并升级控制软件');
        END IF;

        -- 新预约：8 点到 22 点之间，每 15 分钟平均 0.75 个；时段冲突时一半的人加入候补
        IF v_hour BETWEEN 8 AND 21 THEN
            n_iter := (random() < 0.5)::int + (random() < 0.25)::int;
            FOR i IN 1 .. n_iter LOOP
                SELECT * INTO rec FROM sim_pair ORDER BY -ln(1 - random()) / w LIMIT 1;
                SELECT * INTO v_dev FROM device WHERE device_id = rec.device_id;
                v_day := v_local::date + floor(random() * 7)::int;
                SELECT open_time, close_time INTO v_open, v_close
                FROM device_open_hours WHERE device_id = v_dev.device_id AND weekday = extract(isodow FROM v_day);
                CONTINUE WHEN NOT FOUND;
                v_len := v_dev.min_slot_min + v_dev.slot_step_min * floor(random() *
                         ((LEAST(v_dev.max_slot_min, 240) - v_dev.min_slot_min) / v_dev.slot_step_min + 1))::int;
                v_slots := ((extract(epoch FROM v_close - v_open) / 60 - v_len) / v_dev.slot_step_min)::int;
                CONTINUE WHEN v_slots < 0;
                v_s := (v_day + v_open + make_interval(mins => v_dev.slot_step_min * floor(random() * (v_slots + 1))::int))
                       AT TIME ZONE tz;
                CONTINUE WHEN v_s <= t;
                v_purpose := v_purposes[1 + floor(random() * array_length(v_purposes, 1))::int];
                v_ok := pg_temp.sim_try(format('SELECT sp_create_reservation(%s, %s, %L, %L, %L)',
                    rec.user_id, v_dev.device_id, v_s, v_s + make_interval(mins => v_len), v_purpose));
                IF NOT v_ok AND random() < 0.5 THEN
                    PERFORM pg_temp.sim_try(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)',
                        rec.user_id, v_dev.device_id, v_s, v_s + make_interval(mins => v_len), v_purpose));
                END IF;
            END LOOP;
        END IF;

        t := t + interval '15 minutes';
    END LOOP;

    PERFORM set_config('app.fake_now', '', true);

    -- 回到真实的当前时刻，补几个固定的演示场景（结果取决于当时的占用情况，失败的会被跳过）
    -- 1. 需审批设备上的待审批预约（放在接下来的两个工作日，周末这两台设备不开放）
    SELECT min(g)::date INTO v_wd1 FROM generate_series((now() AT TIME ZONE tz)::date + 1, (now() AT TIME ZONE tz)::date + 7, interval '1 day') g
    WHERE extract(isodow FROM g) <= 5;
    SELECT min(g)::date INTO v_wd2 FROM generate_series(v_wd1 + 1, v_wd1 + 7, interval '1 day') g
    WHERE extract(isodow FROM g) <= 5;
    PERFORM pg_temp.sim_try(format('SELECT sp_create_reservation(%s, %s, %L, %L, %L)',
        (SELECT user_id FROM app_user WHERE account = '24320203'),
        (SELECT device_id FROM device WHERE asset_no = 'ATC-GCMS-0001'),
        (v_wd1 + time '14:00') AT TIME ZONE tz,
        (v_wd1 + time '16:00') AT TIME ZONE tz, '植物精油挥发性成分分析'));
    PERFORM pg_temp.sim_try(format('SELECT sp_create_reservation(%s, %s, %L, %L, %L)',
        (SELECT user_id FROM app_user WHERE account = '24310104'),
        (SELECT device_id FROM device WHERE asset_no = 'ATC-EM-0002'),
        (v_wd2 + time '09:00') AT TIME ZONE tz,
        (v_wd2 + time '12:00') AT TIME ZONE tz, '钙钛矿纳米晶高分辨成像'));
    -- 2. 热门设备上已被占用的时段，另一位有资质的用户加入候补
    FOR rec IN SELECT x.res_id, x.device_id, x.user_id, x.period FROM reservation x
               JOIN device d ON d.device_id = x.device_id
               WHERE d.asset_no IN ('ATC-EM-0001', 'ATC-NMR-0001', 'MSE-XRD-0001')
                 AND x.status = 'approved' AND lower(x.period) > now() + interval '1 day'
               ORDER BY lower(x.period) LIMIT 3 LOOP
        PERFORM pg_temp.sim_try(format('SELECT sp_join_waitlist(%s, %s, %L, %L, %L)',
            p.user_id, rec.device_id, lower(rec.period), upper(rec.period), '课题组急需补测数据'))
        FROM (SELECT sp.user_id FROM sim_pair sp
              WHERE sp.device_id = rec.device_id AND sp.user_id <> rec.user_id
                AND NOT fn_is_suspended(sp.user_id, now())
              ORDER BY sp.user_id LIMIT 1) p;
    END LOOP;
    -- 3. 两份待审核的资质申请
    PERFORM pg_temp.sim_try(format('SELECT sp_apply_cert(%s, %s, 2, 16, 86.5, %L)',
        (SELECT user_id FROM app_user WHERE account = '24310103'),
        (SELECT cert_type_id FROM cert_type WHERE code = 'EM'),
        '已参加电镜中心两期培训，在台式电镜上独立完成 20 余次测试，熟悉喷金制样流程。'));
    PERFORM pg_temp.sim_try(format('SELECT sp_apply_cert(%s, %s, 1, 8, 92, %L)',
        (SELECT user_id FROM app_user WHERE account = '24330305'),
        (SELECT cert_type_id FROM cert_type WHERE code = 'BIO'),
        '已完成生物安全二级实验室线上课程和现场考核，熟悉生物安全柜使用与废弃物处理规范。'));

    -- 三天前的通知视为已读
    UPDATE notification SET is_read = true WHERE created_at < now() - interval '3 days';
END $$;

REFRESH MATERIALIZED VIEW mv_device_daily_usage;
ANALYZE reservation, reservation_log, waitlist_entry, violation, user_suspension, notification, cert_application, user_cert, device;

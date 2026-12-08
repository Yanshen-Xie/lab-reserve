-- =====================================================================
-- 02_functions.sql：工具函数与业务存储过程
-- 约定：
--   sp_ 开头的是对外的业务过程，第一个参数是操作人 p_actor（由后端从登录令牌取得）；
--   fn_ 开头的是内部工具函数。
--   业务错误统一用自定义 SQLSTATE 抛出，后端按代码映射 HTTP 状态：
--     LR400 参数不合法  LR401 用户无效  LR403 无权限或资格不足
--     LR404 对象不存在  LR409 业务冲突（时段占用、状态不允许等）
-- =====================================================================

-- ---------------------------------------------------------------------
-- 基础工具
-- ---------------------------------------------------------------------

-- 当前时间。测试和历史数据模拟时可以用 SET app.fake_now 把时钟拨到任意时刻。
CREATE OR REPLACE FUNCTION fn_now() RETURNS timestamptz
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(NULLIF(current_setting('app.fake_now', true), '')::timestamptz, now())
$$;

-- 业务时区（开放时段、按天统计都按北京时间计算）
CREATE OR REPLACE FUNCTION fn_tz() RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT 'Asia/Shanghai'::text $$;

CREATE OR REPLACE FUNCTION fn_fail(p_code text, p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION USING ERRCODE = p_code, MESSAGE = p_msg;
END $$;

CREATE OR REPLACE FUNCTION fn_param_int(p_key text) RETURNS int
LANGUAGE plpgsql STABLE AS $$
DECLARE v int;
BEGIN
    SELECT param_value::int INTO v FROM sys_param WHERE param_key = p_key;
    IF v IS NULL THEN
        RAISE EXCEPTION '缺少系统参数 %', p_key;
    END IF;
    RETURN v;
END $$;

-- 记录本事务的操作人，供触发器写日志时使用（事务结束自动失效）
CREATE OR REPLACE FUNCTION fn_set_actor(p_actor int) RETURNS void
LANGUAGE sql AS $$ SELECT set_config('app.actor_id', COALESCE(p_actor::text, ''), true) $$;

CREATE OR REPLACE FUNCTION fn_actor() RETURNS int
LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.actor_id', true), '')::int $$;

CREATE OR REPLACE FUNCTION fn_require_user(p_actor int) RETURNS app_user
LANGUAGE plpgsql STABLE AS $$
DECLARE u app_user;
BEGIN
    SELECT * INTO u FROM app_user WHERE user_id = p_actor;
    IF NOT FOUND OR NOT u.is_active THEN
        PERFORM fn_fail('LR401', '用户不存在或已停用');
    END IF;
    RETURN u;
END $$;

-- 设备级咨询锁（事务结束自动释放）。加锁顺序约定：
--   凡是会占用或释放某台设备时段的操作，都先取得该设备的锁，再修改预约行；
--   一次要处理多台设备时按设备编号从小到大加锁。
-- 这样"取消后顺延候补"和"直接抢订"不会因为互相等待对方的未提交行而死锁。
CREATE OR REPLACE FUNCTION fn_lock_device(p_device int) RETURNS void
LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(2, p_device) $$;

-- 普通预约共享进入，涉及递补、资格或设备规则变更的事务排他进入。
-- 始终先取得协调锁，再取用户锁、设备锁和业务行锁，避免跨用户递补形成反向等待。
CREATE OR REPLACE FUNCTION fn_lock_schedule(p_exclusive boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    IF p_exclusive THEN
        PERFORM pg_advisory_xact_lock(4, 0);
    ELSE
        PERFORM pg_advisory_xact_lock_shared(4, 0);
    END IF;
END $$;

-- 操作人能否管理某台设备：系统管理员，或该设备所在实验室的负责人
CREATE OR REPLACE FUNCTION fn_can_manage_device(p_actor int, p_device int) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM app_user u
        WHERE u.user_id = p_actor AND u.is_active
          AND (u.role = 'sys_admin'
               OR (u.role = 'lab_admin' AND EXISTS (
                      SELECT 1 FROM device d JOIN lab l ON l.lab_id = d.lab_id
                      WHERE d.device_id = p_device AND l.manager_id = p_actor))))
$$;

CREATE OR REPLACE FUNCTION fn_notify(p_user int, p_kind text, p_title text, p_content text,
                                     p_res bigint DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
    INSERT INTO notification (user_id, kind, title, content, res_id, created_at)
    VALUES (p_user, p_kind, p_title, p_content, p_res, fn_now())
$$;

-- 把时间格式化成 "12月05日 14:00" 这样的中文短格式，用于通知内容
CREATE OR REPLACE FUNCTION fn_fmt(p_ts timestamptz) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT to_char(p_ts AT TIME ZONE fn_tz(), 'MM"月"DD"日" HH24:MI')
$$;

CREATE OR REPLACE FUNCTION fn_fmt_range(p tstzrange) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT fn_fmt(lower(p)) || '–' || to_char(upper(p) AT TIME ZONE fn_tz(), 'HH24:MI')
$$;

-- ---------------------------------------------------------------------
-- 资格判断
-- ---------------------------------------------------------------------

-- 用户在某时刻持有的某类操作证的有效等级，没有则为 0
CREATE OR REPLACE FUNCTION fn_cert_level(p_user int, p_cert_type int, p_at timestamptz) RETURNS int
LANGUAGE sql STABLE AS $$
    SELECT COALESCE((
        SELECT level FROM user_cert
        WHERE user_id = p_user AND cert_type_id = p_cert_type
          AND status = 'valid' AND issued_at <= p_at AND expires_at > p_at), 0)
$$;

-- 用户使用某设备时还缺哪些资质（返回空集表示资质齐全）
CREATE OR REPLACE FUNCTION fn_missing_certs(p_user int, p_device int, p_at timestamptz)
RETURNS TABLE (cert_type_id int, cert_name varchar, required_level smallint, held_level int)
LANGUAGE sql STABLE AS $$
    SELECT r.cert_type_id, c.name, r.min_level, fn_cert_level(p_user, r.cert_type_id, p_at)
    FROM device_requirement r JOIN cert_type c ON c.cert_type_id = r.cert_type_id
    WHERE r.device_id = p_device
      AND fn_cert_level(p_user, r.cert_type_id, p_at) < r.min_level
    ORDER BY r.cert_type_id
$$;

CREATE OR REPLACE FUNCTION fn_missing_certs_text(p_user int, p_device int, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT string_agg(format('%s（需 %s 级，当前 %s 级）', cert_name, required_level, held_level), '、')
    FROM fn_missing_certs(p_user, p_device, p_at)
$$;

CREATE OR REPLACE FUNCTION fn_is_suspended(p_user int, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM user_suspension
                   WHERE user_id = p_user AND lifted_at IS NULL AND period @> p_at)
$$;

-- 时段是否落在设备当天的开放时间内（不允许跨天）
CREATE OR REPLACE FUNCTION fn_in_open_hours(p_device int, p tstzrange) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1
        FROM device_open_hours h,
             LATERAL (SELECT (lower(p) AT TIME ZONE fn_tz())::date AS d) day
        WHERE h.device_id = p_device
          AND h.weekday = extract(isodow FROM day.d)
          AND lower(p) >= (day.d + h.open_time) AT TIME ZONE fn_tz()
          AND upper(p) <= (day.d + h.close_time) AT TIME ZONE fn_tz())
$$;

-- 预约和候补共用的时段合法性检查：设备状态、提前量、时长、对齐、开放时间
CREATE OR REPLACE FUNCTION fn_check_slot(p_dev device, p_start timestamptz, p_end timestamptz,
                                         p_now timestamptz) RETURNS tstzrange
LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_minutes   numeric;
    v_start_min numeric;
    v_period    tstzrange;
BEGIN
    IF p_dev.status <> 'available' THEN
        PERFORM fn_fail('LR409', '设备当前处于' ||
            CASE p_dev.status WHEN 'maintenance' THEN '维护' WHEN 'fault' THEN '故障' ELSE '停用' END ||
            '状态，暂不开放预约');
    END IF;
    IF p_start IS NULL OR p_end IS NULL OR p_start >= p_end THEN
        PERFORM fn_fail('LR400', '结束时间必须晚于开始时间');
    END IF;
    IF p_start <= p_now THEN
        PERFORM fn_fail('LR400', '只能预约将来的时段');
    END IF;
    IF p_start > p_now + make_interval(days => p_dev.max_advance_days) THEN
        PERFORM fn_fail('LR400', format('该设备最多提前 %s 天预约', p_dev.max_advance_days));
    END IF;
    v_minutes := extract(epoch FROM p_end - p_start) / 60;
    IF v_minutes < p_dev.min_slot_min OR v_minutes > p_dev.max_slot_min THEN
        PERFORM fn_fail('LR400', format('单次预约时长须在 %s 到 %s 分钟之间',
                                         p_dev.min_slot_min, p_dev.max_slot_min));
    END IF;
    v_start_min := extract(epoch FROM (p_start AT TIME ZONE fn_tz())
                                    - date_trunc('day', p_start AT TIME ZONE fn_tz())) / 60;
    IF v_start_min % p_dev.slot_step_min <> 0 OR v_minutes % p_dev.slot_step_min <> 0 THEN
        PERFORM fn_fail('LR400', format('预约时间须按 %s 分钟对齐', p_dev.slot_step_min));
    END IF;
    v_period := tstzrange(p_start, p_end, '[)');
    IF NOT fn_in_open_hours(p_dev.device_id, v_period) THEN
        PERFORM fn_fail('LR400', '所选时段不在设备开放时间内');
    END IF;
    IF EXISTS (SELECT 1 FROM device_downtime
               WHERE device_id = p_dev.device_id AND period && v_period) THEN
        PERFORM fn_fail('LR409', '所选时段设备安排了停机维护');
    END IF;
    RETURN v_period;
END $$;

-- 用户是否具备预约资格（未暂停、资质齐全），不满足时抛出原因
CREATE OR REPLACE FUNCTION fn_check_eligible(p_user int, p_device int, p tstzrange, p_now timestamptz)
RETURNS void LANGUAGE plpgsql STABLE AS $$
DECLARE v_missing text;
BEGIN
    PERFORM fn_require_user(p_user);
    IF fn_is_suspended(p_user, p_now) THEN
        PERFORM fn_fail('LR403', '你的预约资格处于暂停期，暂停结束前不能预约');
    END IF;
    -- 左闭右开的使用时段，证书须覆盖开始及结束前的最后一个微秒。
    v_missing := COALESCE(fn_missing_certs_text(p_user, p_device, lower(p)),
                         fn_missing_certs_text(p_user, p_device, upper(p) - interval '1 microsecond'));
    IF v_missing IS NOT NULL THEN
        PERFORM fn_fail('LR403', '缺少操作资质：' || v_missing);
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 候补顺延：某段时间被释放后，按排队先后把候补者依次转成"候补待确认"预约
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_promote_waitlist(p_device int, p_range tstzrange) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    v_dev    device;
    w        waitlist_entry;
    v_res    bigint;
    v_count  int := 0;
    v_reason text;
BEGIN
    PERFORM fn_lock_schedule(true);
    -- 同一设备的顺延串行执行，避免两个释放事务同时把同一条候补转成预约（调用方通常已持有该锁，可重入）
    PERFORM fn_lock_device(p_device);
    SELECT * INTO v_dev FROM device WHERE device_id = p_device;
    IF v_dev.status <> 'available' THEN
        RETURN 0;
    END IF;

    FOR w IN
        SELECT * FROM waitlist_entry
        WHERE device_id = p_device AND status = 'waiting'
          AND period && p_range AND lower(period) > v_now
        ORDER BY created_at, wait_id
        FOR UPDATE SKIP LOCKED
    LOOP
        -- 候补时段必须整段空闲才能顺延
        CONTINUE WHEN EXISTS (
            SELECT 1 FROM reservation
            WHERE device_id = p_device AND period && w.period
              AND status IN ('pending', 'offered', 'approved', 'in_use'));

        v_reason := NULL;
        BEGIN
            PERFORM fn_check_slot(v_dev, lower(w.period), upper(w.period), v_now);
            PERFORM fn_check_eligible(w.user_id, p_device, w.period, v_now);
        EXCEPTION WHEN SQLSTATE 'LR400' OR SQLSTATE 'LR401' OR SQLSTATE 'LR403' OR SQLSTATE 'LR409' THEN
            v_reason := SQLERRM;
        END;
        IF v_reason IS NOT NULL THEN
            UPDATE waitlist_entry SET status = 'expired', closed_at = v_now WHERE wait_id = w.wait_id;
            PERFORM fn_notify(w.user_id, 'waitlist', '候补已失效',
                format('%s %s 的候补未能顺延：%s。', v_dev.name, fn_fmt_range(w.period), v_reason));
            CONTINUE;
        END IF;

        -- 递补和普通下单共用配额；满额者保留排队，释放配额后的定时任务会重试。
        IF (SELECT count(*) FROM reservation
            WHERE user_id = w.user_id AND status IN ('pending', 'offered', 'approved')
              AND upper(period) > v_now) >= fn_param_int('max_active_reservations') THEN
            CONTINUE;
        END IF;

        BEGIN
            INSERT INTO reservation (device_id, user_id, period, purpose, status, wait_id,
                                     offer_expires_at, created_at, updated_at)
            VALUES (p_device, w.user_id, w.period, w.purpose, 'offered', w.wait_id,
                    LEAST(v_now + make_interval(mins => fn_param_int('offer_window_min')), lower(w.period)),
                    v_now, v_now)
            RETURNING res_id INTO v_res;
        EXCEPTION WHEN exclusion_violation THEN
            CONTINUE;   -- 并发情况下时段刚被别人占用，跳过这一条
        END;

        UPDATE waitlist_entry SET status = 'offered' WHERE wait_id = w.wait_id;
        PERFORM fn_notify(w.user_id, 'offer', '候补名额已到',
            format('%s %s 有空位了，请在 %s 前确认，逾期名额会顺延给下一位。',
                   v_dev.name, fn_fmt_range(w.period),
                   fn_fmt((SELECT offer_expires_at FROM reservation WHERE res_id = v_res))),
            v_res);
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END $$;

-- ---------------------------------------------------------------------
-- 预约
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_create_reservation(p_actor int, p_device int, p_start timestamptz,
                                                 p_end timestamptz, p_purpose text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    v_dev    device;
    v_period tstzrange;
    v_status res_status;
    v_id     bigint;
    v_mgr    int;
BEGIN
    PERFORM fn_lock_schedule();
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    -- 同一用户的下单串行化，保证"同时生效的预约数上限"在并发下也成立
    PERFORM pg_advisory_xact_lock(1, p_actor);
    PERFORM fn_lock_device(p_device);
    SELECT * INTO v_dev FROM device WHERE device_id = p_device;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '设备不存在');
    END IF;
    IF p_purpose IS NULL OR length(btrim(p_purpose)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写实验用途');
    END IF;
    v_period := fn_check_slot(v_dev, p_start, p_end, v_now);
    PERFORM fn_check_eligible(p_actor, p_device, v_period, v_now);

    IF (SELECT count(*) FROM reservation
        WHERE user_id = p_actor AND status IN ('pending', 'offered', 'approved')
          AND upper(period) > v_now) >= fn_param_int('max_active_reservations') THEN
        PERFORM fn_fail('LR409', format('同时生效的预约最多 %s 个，请先完成或取消已有预约',
                                         fn_param_int('max_active_reservations')));
    END IF;

    v_status := CASE WHEN v_dev.needs_approval THEN 'pending' ELSE 'approved' END;
    BEGIN
        INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
        VALUES (p_device, p_actor, v_period, btrim(p_purpose), v_status, v_now, v_now)
        RETURNING res_id INTO v_id;
    EXCEPTION WHEN exclusion_violation THEN
        PERFORM fn_fail('LR409', '该时段已被占用，可以加入候补队列');
    END;

    IF v_status = 'pending' THEN
        SELECT l.manager_id INTO v_mgr FROM lab l WHERE l.lab_id = v_dev.lab_id;
        PERFORM fn_notify(v_mgr, 'review', '有新的预约待审批',
            format('%s 申请使用 %s（%s）。', (SELECT name FROM app_user WHERE user_id = p_actor),
                   v_dev.name, fn_fmt_range(v_period)), v_id);
    END IF;
    RETURN v_id;
END $$;

-- 取消预约：本人取消记为 cancelled，管理员撤销记为 revoked；临近开始才取消记一次违规
CREATE OR REPLACE FUNCTION sp_cancel_reservation(p_actor int, p_res bigint, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_now   timestamptz := fn_now();
    r       reservation;
    v_owner boolean;
    v_dev   device;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM fn_lock_device((SELECT device_id FROM reservation WHERE res_id = p_res));
    SELECT * INTO r FROM reservation WHERE res_id = p_res FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '预约不存在');
    END IF;
    v_owner := r.user_id = p_actor;
    IF NOT v_owner AND NOT fn_can_manage_device(p_actor, r.device_id) THEN
        PERFORM fn_fail('LR403', '只能取消自己的预约');
    END IF;
    IF r.status NOT IN ('pending', 'offered', 'approved') THEN
        PERFORM fn_fail('LR409', '当前状态的预约不能取消');
    END IF;
    IF lower(r.period) <= v_now THEN
        PERFORM fn_fail('LR409', '预约已经开始，不能取消');
    END IF;
    IF NOT v_owner AND (p_reason IS NULL OR length(btrim(p_reason)) = 0) THEN
        PERFORM fn_fail('LR400', '管理员撤销预约需要填写原因');
    END IF;

    UPDATE reservation
    SET status = CASE WHEN v_owner THEN 'cancelled'::res_status ELSE 'revoked'::res_status END,
        cancel_reason = COALESCE(NULLIF(btrim(p_reason), ''),
                                 CASE WHEN r.status = 'offered' THEN '放弃候补名额' ELSE '用户取消' END)
    WHERE res_id = p_res;

    IF r.status = 'offered' THEN
        -- 本人放弃记为 declined；管理员撤销记为 cancelled
        UPDATE waitlist_entry
        SET status = CASE WHEN v_owner THEN 'declined'::wait_status ELSE 'cancelled'::wait_status END, closed_at = v_now
        WHERE wait_id = r.wait_id;
    END IF;

    SELECT * INTO v_dev FROM device WHERE device_id = r.device_id;
    IF v_owner AND r.status = 'approved'
       AND lower(r.period) - v_now < make_interval(hours => fn_param_int('cancel_free_hours')) THEN
        INSERT INTO violation (user_id, res_id, vio_type, points, description, created_at)
        SELECT r.user_id, r.res_id, code, default_points,
               format('%s %s 开始前 %s 分钟内取消', v_dev.name, fn_fmt_range(r.period),
                      fn_param_int('cancel_free_hours') * 60),
               v_now
        FROM violation_type WHERE code = 'LATE_CANCEL'
        ON CONFLICT (res_id, vio_type) WHERE res_id IS NOT NULL DO NOTHING;
    END IF;
    IF NOT v_owner THEN
        PERFORM fn_notify(r.user_id, 'revoked', '预约被撤销',
            format('你预约的 %s %s 已被管理员撤销，原因：%s。', v_dev.name, fn_fmt_range(r.period), p_reason),
            r.res_id);
    END IF;

    PERFORM fn_promote_waitlist(r.device_id, r.period);
END $$;

-- 审批预约（需审批的设备）
CREATE OR REPLACE FUNCTION sp_review_reservation(p_actor int, p_res bigint, p_approve boolean,
                                                 p_comment text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_now timestamptz := fn_now();
    r     reservation;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM fn_lock_device((SELECT device_id FROM reservation WHERE res_id = p_res));
    SELECT * INTO r FROM reservation WHERE res_id = p_res FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '预约不存在');
    END IF;
    IF NOT fn_can_manage_device(p_actor, r.device_id) THEN
        PERFORM fn_fail('LR403', '只能审批自己负责的实验室的设备预约');
    END IF;
    IF r.status <> 'pending' THEN
        PERFORM fn_fail('LR409', '该预约不在待审批状态');
    END IF;
    IF lower(r.period) <= v_now THEN
        PERFORM fn_fail('LR409', '预约开始时间已过，不能再审批');
    END IF;
    IF NOT p_approve AND (p_comment IS NULL OR length(btrim(p_comment)) = 0) THEN
        PERFORM fn_fail('LR400', '驳回时请填写理由');
    END IF;

    UPDATE reservation
    SET status = CASE WHEN p_approve THEN 'approved'::res_status ELSE 'rejected'::res_status END,
        reviewer_id = p_actor, reviewed_at = v_now, review_comment = NULLIF(btrim(p_comment), '')
    WHERE res_id = p_res;

    PERFORM fn_notify(r.user_id, 'review',
        CASE WHEN p_approve THEN '预约已通过' ELSE '预约被驳回' END,
        format('%s %s 的预约%s。', (SELECT name FROM device WHERE device_id = r.device_id),
               fn_fmt_range(r.period),
               CASE WHEN p_approve THEN '已通过审批' ELSE '被驳回，理由：' || p_comment END),
        r.res_id);
    IF NOT p_approve THEN
        PERFORM fn_promote_waitlist(r.device_id, r.period);
    END IF;
END $$;

-- 确认候补名额
CREATE OR REPLACE FUNCTION sp_accept_offer(p_actor int, p_res bigint) RETURNS res_status
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    r        reservation;
    v_status res_status;
BEGIN
    PERFORM fn_lock_schedule();
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM pg_advisory_xact_lock(1, p_actor);
    PERFORM fn_lock_device((SELECT device_id FROM reservation WHERE res_id = p_res));
    SELECT * INTO r FROM reservation WHERE res_id = p_res FOR UPDATE;
    IF NOT FOUND OR r.user_id <> p_actor THEN
        PERFORM fn_fail('LR404', '预约不存在');
    END IF;
    IF r.status <> 'offered' THEN
        PERFORM fn_fail('LR409', '该预约不是待确认的候补名额');
    END IF;
    IF v_now >= r.offer_expires_at THEN
        PERFORM fn_fail('LR409', '已超过确认时限，名额已失效');
    END IF;
    PERFORM fn_check_eligible(p_actor, r.device_id, r.period, v_now);

    IF (SELECT count(*) FROM reservation
        WHERE user_id = p_actor AND status IN ('pending', 'offered', 'approved')
          AND upper(period) > v_now) > fn_param_int('max_active_reservations') THEN
        PERFORM fn_fail('LR409', '当前生效预约超过配额，请先取消多余预约');
    END IF;

    SELECT CASE WHEN needs_approval THEN 'pending'::res_status ELSE 'approved'::res_status END
    INTO v_status FROM device WHERE device_id = r.device_id;
    UPDATE reservation SET status = v_status WHERE res_id = p_res;
    UPDATE waitlist_entry SET status = 'accepted', closed_at = v_now WHERE wait_id = r.wait_id;
    IF v_status = 'pending' THEN
        PERFORM fn_notify((SELECT l.manager_id FROM device d JOIN lab l ON l.lab_id=d.lab_id WHERE d.device_id=r.device_id),
            'review', '有新的候补预约待审批',
            format('%s 确认了 %s 的候补名额，请及时审批。', (SELECT name FROM app_user WHERE user_id=p_actor), fn_fmt_range(r.period)), p_res);
    END IF;
    RETURN v_status;
END $$;

-- 签到：开始前 checkin_early_min 分钟到开始后 noshow_grace_min 分钟之间
CREATE OR REPLACE FUNCTION sp_check_in(p_actor int, p_res bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_now timestamptz := fn_now();
    r     reservation;
BEGIN
    PERFORM fn_lock_schedule();
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM pg_advisory_xact_lock(1, p_actor);
    PERFORM fn_lock_device((SELECT device_id FROM reservation WHERE res_id = p_res));
    SELECT * INTO r FROM reservation WHERE res_id = p_res FOR UPDATE;
    IF NOT FOUND OR r.user_id <> p_actor THEN
        PERFORM fn_fail('LR404', '预约不存在');
    END IF;
    IF r.status <> 'approved' THEN
        PERFORM fn_fail('LR409', '只有已确认的预约可以签到');
    END IF;
    IF v_now < lower(r.period) - make_interval(mins => fn_param_int('checkin_early_min')) THEN
        PERFORM fn_fail('LR409', format('最早在开始前 %s 分钟签到', fn_param_int('checkin_early_min')));
    END IF;
    IF v_now > lower(r.period) + make_interval(mins => fn_param_int('noshow_grace_min')) THEN
        PERFORM fn_fail('LR409', '已超过签到时限');
    END IF;
    IF (SELECT status FROM device WHERE device_id = r.device_id) <> 'available' THEN
        PERFORM fn_fail('LR409', '设备当前不可用，请联系管理员');
    END IF;
    PERFORM fn_check_eligible(p_actor, r.device_id, r.period, v_now);
    IF EXISTS (SELECT 1 FROM reservation
               WHERE device_id = r.device_id AND status = 'in_use' AND res_id <> p_res) THEN
        PERFORM fn_fail('LR409', '设备仍有使用者，请等待上一位签退后再签到');
    END IF;
    UPDATE reservation SET status = 'in_use', check_in_at = v_now WHERE res_id = p_res;
END $$;

-- 签退：超出结束时间 overtime_grace_min 分钟以上记超时违规；提前签退会释放剩余时段给候补
CREATE OR REPLACE FUNCTION sp_check_out(p_actor int, p_res bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_now  timestamptz := fn_now();
    r      reservation;
    v_over int;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM fn_lock_device((SELECT device_id FROM reservation WHERE res_id = p_res));
    SELECT * INTO r FROM reservation WHERE res_id = p_res FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '预约不存在');
    END IF;
    IF r.user_id <> p_actor AND NOT fn_can_manage_device(p_actor, r.device_id) THEN
        PERFORM fn_fail('LR403', '只能为自己的预约签退');
    END IF;
    IF r.status <> 'in_use' THEN
        PERFORM fn_fail('LR409', '只有使用中的预约可以签退');
    END IF;
    UPDATE reservation SET status = 'completed', check_out_at = v_now WHERE res_id = p_res;

    v_over := floor(extract(epoch FROM v_now - upper(r.period)) / 60);
    IF v_over > fn_param_int('overtime_grace_min') THEN
        INSERT INTO violation (user_id, res_id, vio_type, points, description, created_at)
        SELECT r.user_id, r.res_id, code, default_points,
               format('%s 超时使用 %s 分钟', (SELECT name FROM device WHERE device_id = r.device_id), v_over),
               v_now
        FROM violation_type WHERE code = 'OVERTIME'
        ON CONFLICT (res_id, vio_type) WHERE res_id IS NOT NULL DO NOTHING;
    ELSIF v_now < upper(r.period) THEN
        PERFORM fn_promote_waitlist(r.device_id, tstzrange(v_now, upper(r.period), '[)'));
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 候补
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_join_waitlist(p_actor int, p_device int, p_start timestamptz,
                                            p_end timestamptz, p_purpose text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    v_dev    device;
    v_period tstzrange;
    v_id     bigint;
BEGIN
    PERFORM fn_lock_schedule();
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM pg_advisory_xact_lock(1, p_actor);
    PERFORM fn_lock_device(p_device);
    SELECT * INTO v_dev FROM device WHERE device_id = p_device;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '设备不存在');
    END IF;
    IF p_purpose IS NULL OR length(btrim(p_purpose)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写实验用途');
    END IF;
    v_period := fn_check_slot(v_dev, p_start, p_end, v_now);
    PERFORM fn_check_eligible(p_actor, p_device, v_period, v_now);

    IF NOT EXISTS (SELECT 1 FROM reservation
                   WHERE device_id = p_device AND period && v_period
                     AND status IN ('pending', 'offered', 'approved', 'in_use')) THEN
        PERFORM fn_fail('LR409', '该时段目前空闲，可以直接预约');
    END IF;
    IF EXISTS (SELECT 1 FROM reservation
               WHERE device_id = p_device AND period && v_period AND user_id = p_actor
                 AND status IN ('pending', 'offered', 'approved', 'in_use')) THEN
        PERFORM fn_fail('LR409', '你已预约了与该时段重叠的时间');
    END IF;
    IF (SELECT count(*) FROM waitlist_entry
        WHERE user_id = p_actor AND status IN ('waiting', 'offered')) >= fn_param_int('max_waitlist_entries') THEN
        PERFORM fn_fail('LR409', format('同时进行中的候补最多 %s 条', fn_param_int('max_waitlist_entries')));
    END IF;

    BEGIN
        INSERT INTO waitlist_entry (device_id, user_id, period, purpose, created_at)
        VALUES (p_device, p_actor, v_period, btrim(p_purpose), v_now)
        RETURNING wait_id INTO v_id;
    EXCEPTION WHEN exclusion_violation THEN
        PERFORM fn_fail('LR409', '你已在该设备重叠时段的候补队列中');
    END;
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION sp_cancel_waitlist(p_actor int, p_wait bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE w waitlist_entry;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    SELECT * INTO w FROM waitlist_entry WHERE wait_id = p_wait FOR UPDATE;
    IF NOT FOUND OR w.user_id <> p_actor THEN
        PERFORM fn_fail('LR404', '候补记录不存在');
    END IF;
    IF w.status <> 'waiting' THEN
        PERFORM fn_fail('LR409', '只能取消排队中的候补；已到名额请在"我的预约"里确认或放弃');
    END IF;
    UPDATE waitlist_entry SET status = 'cancelled', closed_at = fn_now() WHERE wait_id = p_wait;
END $$;

-- 排队位置：同设备、时段重叠、排在前面的候补数 + 1
CREATE OR REPLACE FUNCTION fn_waitlist_position(p_wait bigint) RETURNS int
LANGUAGE sql STABLE AS $$
    SELECT (count(*) + 1)::int
    FROM waitlist_entry w, waitlist_entry me
    WHERE me.wait_id = p_wait AND w.device_id = me.device_id AND w.status = 'waiting'
      AND w.period && me.period AND (w.created_at, w.wait_id) < (me.created_at, me.wait_id)
$$;

-- ---------------------------------------------------------------------
-- 定时任务：爽约判定、超时未审批、候补确认超时、自动签退、过期候补
-- 由后端每分钟调用一次；可重复执行（幂等），并发执行也不会重复处理
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_run_jobs() RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
    v_now      timestamptz := fn_now();
    r          reservation;
    v_dev_name text;
    n_noshow   int := 0;
    n_pending  int := 0;
    n_offer    int := 0;
    n_auto     int := 0;
    n_wait     int := 0;
    n_remind   int := 0;
    n_cert     int := 0;
    rc         record;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_set_actor(NULL);

    -- 1. 爽约：已确认但过了签到宽限仍未签到
    FOR r IN SELECT * FROM reservation
             WHERE status = 'approved'
               -- 写成"列 < 常量"的形式，才能用上部分索引 idx_res_approved_start（见 perf 对比 Q4/Q4b）
               AND lower(period) < v_now - make_interval(mins => fn_param_int('noshow_grace_min'))
             ORDER BY device_id, res_id FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM fn_lock_device(r.device_id);
        UPDATE reservation SET status = 'no_show' WHERE res_id = r.res_id;
        SELECT name INTO v_dev_name FROM device WHERE device_id = r.device_id;
        INSERT INTO violation (user_id, res_id, vio_type, points, description, created_at)
        SELECT r.user_id, r.res_id, code, default_points,
               format('%s %s 预约后未签到', v_dev_name, fn_fmt_range(r.period)), v_now
        FROM violation_type WHERE code = 'NO_SHOW'
        ON CONFLICT (res_id, vio_type) WHERE res_id IS NOT NULL DO NOTHING;
        PERFORM fn_notify(r.user_id, 'violation', '爽约记录',
            format('你预约的 %s %s 未按时签到，已记爽约一次。', v_dev_name, fn_fmt_range(r.period)), r.res_id);
        IF upper(r.period) > v_now THEN
            PERFORM fn_promote_waitlist(r.device_id, tstzrange(v_now, upper(r.period), '[)'));
        END IF;
        n_noshow := n_noshow + 1;
    END LOOP;

    -- 2. 到开始时间仍未审批的预约失效
    FOR r IN SELECT * FROM reservation
             WHERE status = 'pending' AND lower(period) <= v_now
             ORDER BY res_id FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE reservation SET status = 'expired', cancel_reason = '超时未审批' WHERE res_id = r.res_id;
        PERFORM fn_notify(r.user_id, 'review', '预约已失效',
            format('%s %s 的预约在开始前未获审批，已自动失效。',
                   (SELECT name FROM device WHERE device_id = r.device_id), fn_fmt_range(r.period)), r.res_id);
        IF upper(r.period) > v_now THEN
            PERFORM fn_promote_waitlist(r.device_id, tstzrange(v_now, upper(r.period), '[)'));
        END IF;
        n_pending := n_pending + 1;
    END LOOP;

    -- 3. 候补名额超时未确认：失效并顺延给下一位
    FOR r IN SELECT * FROM reservation
             WHERE status = 'offered' AND offer_expires_at <= v_now
             ORDER BY device_id, res_id FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM fn_lock_device(r.device_id);
        UPDATE reservation SET status = 'expired', cancel_reason = '候补名额超时未确认' WHERE res_id = r.res_id;
        UPDATE waitlist_entry SET status = 'expired', closed_at = v_now WHERE wait_id = r.wait_id;
        PERFORM fn_notify(r.user_id, 'waitlist', '候补名额已失效',
            format('%s %s 的候补名额未在时限内确认，已顺延给下一位。',
                   (SELECT name FROM device WHERE device_id = r.device_id), fn_fmt_range(r.period)), r.res_id);
        PERFORM fn_promote_waitlist(r.device_id, r.period);
        n_offer := n_offer + 1;
    END LOOP;

    -- 4. 结束后超过 autocheckout_min 分钟仍未签退：系统按预约结束时间自动签退
    FOR r IN SELECT * FROM reservation
             WHERE status = 'in_use'
               AND upper(period) < v_now - make_interval(mins => fn_param_int('autocheckout_min'))
             ORDER BY res_id FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE reservation SET status = 'completed', check_out_at = GREATEST(upper(r.period), r.check_in_at)
        WHERE res_id = r.res_id;
        n_auto := n_auto + 1;
    END LOOP;

    -- 5. 时段已开始仍在排队的候补自动结束
    UPDATE waitlist_entry SET status = 'expired', closed_at = v_now
    WHERE status = 'waiting' AND lower(period) <= v_now;
    GET DIAGNOSTICS n_wait = ROW_COUNT;

    -- 配额曾满额的候补保留排队；其他设备释放配额后，下一次任务重新尝试。
    FOR rc IN SELECT DISTINCT device_id FROM waitlist_entry
              WHERE status = 'waiting' AND lower(period) > v_now ORDER BY device_id
    LOOP
        PERFORM fn_promote_waitlist(rc.device_id, tstzrange(v_now, NULL, '[)'));
    END LOOP;

    -- 6. 开始前提醒（每个预约只提醒一次）
    FOR r IN UPDATE reservation SET reminded_at = v_now
             WHERE status = 'approved' AND reminded_at IS NULL
               AND lower(period) > v_now
               AND lower(period) <= v_now + make_interval(mins => fn_param_int('remind_before_min'))
             RETURNING *
    LOOP
        PERFORM fn_notify(r.user_id, 'remind', '预约即将开始',
            format('你预约的 %s 将于 %s 开始，请在开始前 %s 分钟内到场签到。',
                   (SELECT name FROM device WHERE device_id = r.device_id), fn_fmt(lower(r.period)),
                   fn_param_int('checkin_early_min')), r.res_id);
        n_remind := n_remind + 1;
    END LOOP;

    -- 7. 操作证到期提醒（每次发证后只提醒一次）
    FOR rc IN UPDATE user_cert uc SET reminded_at = v_now
              FROM cert_type ct
              WHERE ct.cert_type_id = uc.cert_type_id AND uc.status = 'valid' AND uc.reminded_at IS NULL
                AND uc.expires_at > v_now
                AND uc.expires_at <= v_now + make_interval(days => fn_param_int('cert_remind_days'))
              RETURNING uc.user_id, ct.name, uc.level, uc.expires_at
    LOOP
        PERFORM fn_notify(rc.user_id, 'cert', '操作证即将到期',
            format('你的 %s %s 级将于 %s 到期，到期后相关设备将无法预约，请及时申请续期。',
                   rc.name, rc.level, to_char(rc.expires_at AT TIME ZONE fn_tz(), 'YYYY-MM-DD')));
        n_cert := n_cert + 1;
    END LOOP;

    RETURN jsonb_build_object('no_show', n_noshow, 'pending_expired', n_pending,
                              'offer_expired', n_offer, 'auto_checkout', n_auto,
                              'waitlist_expired', n_wait, 'reminded', n_remind, 'cert_reminded', n_cert);
END $$;

-- ---------------------------------------------------------------------
-- 设备状态与停机维护
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_set_device_status(p_actor int, p_device int, p_status device_status,
                                                p_reason text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
    v_old     device_status;
    v_revoked int;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM fn_lock_device(p_device);
    SELECT status INTO v_old FROM device WHERE device_id = p_device FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '设备不存在');
    END IF;
    IF NOT fn_can_manage_device(p_actor, p_device) THEN
        PERFORM fn_fail('LR403', '只能管理自己负责的实验室的设备');
    END IF;
    IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写状态变更原因');
    END IF;
    IF v_old = p_status THEN
        PERFORM fn_fail('LR409', '设备已处于该状态');
    END IF;
    PERFORM set_config('app.status_reason', btrim(p_reason), true);
    UPDATE device SET status = p_status WHERE device_id = p_device;
    -- 触发器会撤销受影响的预约，这里统计一下数量返回给前端
    SELECT count(*) INTO v_revoked FROM reservation
    WHERE device_id = p_device AND status = 'revoked' AND updated_at = fn_now();
    RETURN v_revoked;
END $$;

-- 安排停机维护：撤销与停机时段重叠的预约，并结束重叠的候补
CREATE OR REPLACE FUNCTION sp_add_downtime(p_actor int, p_device int, p_start timestamptz,
                                           p_end timestamptz, p_reason text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    v_period tstzrange;
    v_name   text;
    r        reservation;
    v_count  int := 0;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    IF NOT fn_can_manage_device(p_actor, p_device) THEN
        PERFORM fn_fail('LR403', '只能管理自己负责的实验室的设备');
    END IF;
    IF p_start IS NULL OR p_end IS NULL OR p_start >= p_end THEN
        PERFORM fn_fail('LR400', '结束时间必须晚于开始时间');
    END IF;
    IF p_end <= v_now THEN
        PERFORM fn_fail('LR400', '停机时段必须在将来');
    END IF;
    IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写停机原因');
    END IF;
    v_period := tstzrange(GREATEST(p_start, v_now), p_end, '[)');
    SELECT name INTO v_name FROM device WHERE device_id = p_device;
    PERFORM fn_lock_device(p_device);
    BEGIN
        INSERT INTO device_downtime (device_id, period, reason, created_by, created_at)
        VALUES (p_device, v_period, btrim(p_reason), p_actor, v_now);
    EXCEPTION WHEN exclusion_violation THEN
        PERFORM fn_fail('LR409', '与已有的停机时段重叠');
    END;

    FOR r IN SELECT * FROM reservation
             WHERE device_id = p_device AND period && v_period
               AND status IN ('pending', 'offered', 'approved')
             FOR UPDATE
    LOOP
        UPDATE reservation SET status = 'revoked', cancel_reason = '设备停机维护：' || btrim(p_reason)
        WHERE res_id = r.res_id;
        IF r.status = 'offered' THEN
            UPDATE waitlist_entry SET status = 'cancelled', closed_at = v_now WHERE wait_id = r.wait_id;
        END IF;
        PERFORM fn_notify(r.user_id, 'revoked', '预约因设备维护被撤销',
            format('%s 在 %s 安排了停机维护（%s），你的预约已撤销，不计违规。',
                   v_name, fn_fmt_range(r.period), btrim(p_reason)), r.res_id);
        v_count := v_count + 1;
    END LOOP;

    UPDATE waitlist_entry SET status = 'cancelled', closed_at = v_now
    WHERE device_id = p_device AND status = 'waiting' AND period && v_period;
    RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION sp_remove_downtime(p_actor int, p_downtime int) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE d device_downtime;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    SELECT * INTO d FROM device_downtime WHERE downtime_id = p_downtime FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '停机记录不存在');
    END IF;
    IF NOT fn_can_manage_device(p_actor, d.device_id) THEN
        PERFORM fn_fail('LR403', '只能管理自己负责的实验室的设备');
    END IF;
    IF upper(d.period) <= fn_now() THEN
        PERFORM fn_fail('LR409', '已结束的停机记录不能删除');
    END IF;
    DELETE FROM device_downtime WHERE downtime_id = p_downtime;
END $$;

-- 设备规则立即生效；检查尚未开始的预约和候补，撤销已不符合新规则的记录。
CREATE OR REPLACE FUNCTION sp_revalidate_device(p_actor int, p_device int) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
    v_dev device;
    v_now timestamptz := fn_now();
    r reservation;
    w waitlist_entry;
    v_reason text;
    v_count int := 0;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    PERFORM fn_lock_device(p_device);
    SELECT * INTO v_dev FROM device WHERE device_id = p_device;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '设备不存在');
    END IF;
    IF NOT fn_can_manage_device(p_actor, p_device) THEN
        PERFORM fn_fail('LR403', '只能管理自己负责的实验室的设备');
    END IF;
    FOR r IN SELECT * FROM reservation
             WHERE device_id = p_device AND lower(period) > v_now
               AND status IN ('pending', 'offered', 'approved') ORDER BY res_id FOR UPDATE
    LOOP
        v_reason := NULL;
        BEGIN
            PERFORM fn_check_slot(v_dev, lower(r.period), upper(r.period), v_now);
            PERFORM fn_check_eligible(r.user_id, p_device, r.period, v_now);
        EXCEPTION WHEN SQLSTATE 'LR400' OR SQLSTATE 'LR401' OR SQLSTATE 'LR403' OR SQLSTATE 'LR409' THEN
            v_reason := SQLERRM;
        END;
        IF v_reason IS NOT NULL THEN
            UPDATE reservation SET status = 'revoked', cancel_reason = left('设备规则变更：' || v_reason, 200)
            WHERE res_id = r.res_id;
            PERFORM fn_notify(r.user_id, 'revoked', '预约因设备规则变更被撤销',
                left(format('%s %s 的预约已撤销，不计违规。%s', v_dev.name, fn_fmt_range(r.period), v_reason), 400), r.res_id);
            v_count := v_count + 1;
        END IF;
    END LOOP;
    FOR w IN SELECT * FROM waitlist_entry
             WHERE device_id = p_device AND status = 'waiting' AND lower(period) > v_now
             ORDER BY wait_id FOR UPDATE
    LOOP
        v_reason := NULL;
        BEGIN
            PERFORM fn_check_slot(v_dev, lower(w.period), upper(w.period), v_now);
            PERFORM fn_check_eligible(w.user_id, p_device, w.period, v_now);
        EXCEPTION WHEN SQLSTATE 'LR400' OR SQLSTATE 'LR401' OR SQLSTATE 'LR403' OR SQLSTATE 'LR409' THEN
            v_reason := SQLERRM;
        END;
        IF v_reason IS NOT NULL THEN
            UPDATE waitlist_entry SET status = 'expired', closed_at = v_now WHERE wait_id = w.wait_id;
            PERFORM fn_notify(w.user_id, 'waitlist', '候补因设备规则变更已失效', left(v_reason, 400));
        END IF;
    END LOOP;
    PERFORM fn_promote_waitlist(p_device, tstzrange(v_now, NULL, '[)'));
    RETURN v_count;
END $$;

-- 设备某天的空闲时段：开放时间 减去 占用预约 减去 停机时段 减去 已经过去的时间（用多区间运算）
CREATE OR REPLACE FUNCTION fn_device_free_slots(p_device int, p_day date) RETURNS SETOF tstzrange
LANGUAGE sql STABLE AS $$
    WITH day AS (
        SELECT tstzrange(p_day::timestamp AT TIME ZONE fn_tz(),
                         (p_day + 1)::timestamp AT TIME ZONE fn_tz(), '[)') AS r
    ), open AS (
        SELECT tstzmultirange(tstzrange((p_day + h.open_time) AT TIME ZONE fn_tz(),
                                        (p_day + h.close_time) AT TIME ZONE fn_tz(), '[)')) AS m
        FROM device_open_hours h JOIN device d ON d.device_id = h.device_id
        WHERE h.device_id = p_device AND h.weekday = extract(isodow FROM p_day)
          AND d.status = 'available'
    ), busy AS (
        SELECT COALESCE(range_agg(x.period), '{}'::tstzmultirange) AS m
        FROM (SELECT period FROM reservation, day
              WHERE device_id = p_device AND period && day.r
                AND status IN ('pending', 'offered', 'approved', 'in_use')
              UNION ALL
              SELECT period FROM device_downtime, day
              WHERE device_id = p_device AND period && day.r) x
    )
    SELECT unnest((open.m - busy.m) * tstzmultirange(tstzrange(fn_now(), NULL)))
    FROM open, busy
$$;

-- ---------------------------------------------------------------------
-- 操作资质
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_apply_cert(p_actor int, p_cert_type int, p_level int,
                                         p_hours numeric, p_score numeric, p_statement text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
    v_now  timestamptz := fn_now();
    v_type cert_type;
    v_cur  int;
    v_hist int;
    v_id   int;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    SELECT * INTO v_type FROM cert_type WHERE cert_type_id = p_cert_type;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '操作证类型不存在');
    END IF;
    IF p_level IS NULL OR p_level < 1 OR p_level > v_type.max_level THEN
        PERFORM fn_fail('LR400', format('%s 的等级范围是 1 到 %s 级', v_type.name, v_type.max_level));
    END IF;
    IF p_statement IS NULL OR length(btrim(p_statement)) < 10 THEN
        PERFORM fn_fail('LR400', '培训与操作经历说明不少于 10 个字');
    END IF;
    v_cur := fn_cert_level(p_actor, p_cert_type, v_now);
    -- 证书过期（未被吊销）的，可以按原来的等级申请续期；被吊销的要从头逐级申请
    SELECT level INTO v_hist FROM user_cert
    WHERE user_id = p_actor AND cert_type_id = p_cert_type AND status = 'valid';
    v_hist := GREATEST(COALESCE(v_hist, 0), v_cur);
    IF p_level <= v_cur THEN
        PERFORM fn_fail('LR409', format('你已持有 %s %s 级，不需要再申请该等级', v_type.name, v_cur));
    END IF;
    IF p_level > v_hist + 1 THEN
        PERFORM fn_fail('LR409', format('需逐级申请：请先取得 %s %s 级', v_type.name, v_hist + 1));
    END IF;
    BEGIN
        INSERT INTO cert_application (user_id, cert_type_id, target_level, training_hours,
                                      exam_score, statement, created_at)
        VALUES (p_actor, p_cert_type, p_level, p_hours, p_score, btrim(p_statement), v_now)
        RETURNING app_id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        PERFORM fn_fail('LR409', '该类操作证已有一份待审核的申请');
    END;
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION sp_withdraw_cert_app(p_actor int, p_app int) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE a cert_application;
BEGIN
    PERFORM fn_lock_schedule(true);
    SELECT * INTO a FROM cert_application WHERE app_id = p_app FOR UPDATE;
    IF NOT FOUND OR a.user_id <> p_actor THEN
        PERFORM fn_fail('LR404', '申请不存在');
    END IF;
    IF a.status <> 'pending' THEN
        PERFORM fn_fail('LR409', '只能撤回待审核的申请');
    END IF;
    UPDATE cert_application SET status = 'withdrawn' WHERE app_id = p_app;
END $$;

CREATE OR REPLACE FUNCTION sp_review_cert_app(p_actor int, p_app int, p_approve boolean,
                                              p_comment text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_now  timestamptz := fn_now();
    u      app_user;
    a      cert_application;
    v_type cert_type;
    v_hist int;
BEGIN
    PERFORM fn_lock_schedule(true);
    u := fn_require_user(p_actor);
    IF u.role NOT IN ('lab_admin', 'sys_admin') THEN
        PERFORM fn_fail('LR403', '只有管理员可以审核资质');
    END IF;
    SELECT * INTO a FROM cert_application WHERE app_id = p_app FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '申请不存在');
    END IF;
    IF a.user_id = p_actor THEN
        PERFORM fn_fail('LR403', '不能审核自己的申请');
    END IF;
    IF a.status <> 'pending' THEN
        PERFORM fn_fail('LR409', '该申请已处理');
    END IF;
    IF p_approve AND a.exam_score < fn_param_int('cert_pass_score') THEN
        PERFORM fn_fail('LR409', format('考核成绩低于 %s 分，不能通过', fn_param_int('cert_pass_score')));
    END IF;
    IF NOT p_approve AND (p_comment IS NULL OR length(btrim(p_comment)) = 0) THEN
        PERFORM fn_fail('LR400', '驳回时请填写理由');
    END IF;
    SELECT * INTO v_type FROM cert_type WHERE cert_type_id = a.cert_type_id;

    UPDATE cert_application
    SET status = CASE WHEN p_approve THEN 'approved'::app_status ELSE 'rejected'::app_status END,
        reviewer_id = p_actor, reviewed_at = v_now, review_comment = NULLIF(btrim(p_comment), '')
    WHERE app_id = p_app;

    IF p_approve THEN
        PERFORM fn_require_user(a.user_id);
        SELECT COALESCE(max(level), 0) INTO v_hist FROM user_cert
        WHERE user_id = a.user_id AND cert_type_id = a.cert_type_id AND status = 'valid';
        IF a.target_level > v_hist + 1 THEN
            PERFORM fn_fail('LR409', '当前操作资质已变更，请按现有等级重新申请');
        END IF;
        INSERT INTO user_cert (user_id, cert_type_id, level, issued_at, expires_at, status)
        VALUES (a.user_id, a.cert_type_id, a.target_level, v_now,
                v_now + make_interval(months => v_type.validity_months), 'valid')
        ON CONFLICT (user_id, cert_type_id) DO UPDATE
        SET level = EXCLUDED.level, issued_at = EXCLUDED.issued_at,
            expires_at = EXCLUDED.expires_at, status = 'valid', reminded_at = NULL;
    END IF;
    PERFORM fn_notify(a.user_id, 'cert',
        CASE WHEN p_approve THEN '资质申请已通过' ELSE '资质申请被驳回' END,
        format('%s %s 级申请%s', v_type.name, a.target_level,
               CASE WHEN p_approve THEN '已通过，有效期 ' || v_type.validity_months || ' 个月。'
                    ELSE '被驳回，理由：' || p_comment END));
END $$;

-- 吊销操作证：同时撤销该用户因此失去资质的未开始预约
CREATE OR REPLACE FUNCTION sp_revoke_cert(p_actor int, p_user int, p_cert_type int, p_reason text)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
    v_now   timestamptz := fn_now();
    u       app_user;
    r       reservation;
    v_count int := 0;
BEGIN
    PERFORM fn_lock_schedule(true);
    u := fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    IF u.role NOT IN ('lab_admin', 'sys_admin') THEN
        PERFORM fn_fail('LR403', '只有管理员可以吊销资质');
    END IF;
    IF p_reason IS NULL OR length(btrim(p_reason)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写吊销原因');
    END IF;
    UPDATE user_cert SET status = 'revoked'
    WHERE user_id = p_user AND cert_type_id = p_cert_type AND status = 'valid';
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '该用户没有有效的此类操作证');
    END IF;

    UPDATE cert_application
    SET status = 'withdrawn', review_comment = '原操作证已吊销，请从初级重新申请'
    WHERE user_id = p_user AND cert_type_id = p_cert_type AND status = 'pending';

    UPDATE waitlist_entry w SET status = 'cancelled', closed_at = v_now
    WHERE w.user_id = p_user AND w.status = 'waiting'
      AND EXISTS (SELECT 1 FROM device_requirement dr
                  WHERE dr.device_id = w.device_id AND dr.cert_type_id = p_cert_type);

    FOR r IN SELECT * FROM reservation
             WHERE user_id = p_user AND status IN ('pending', 'offered', 'approved')
               AND lower(period) > v_now
               AND EXISTS (SELECT 1 FROM device_requirement dr
                           WHERE dr.device_id = reservation.device_id AND dr.cert_type_id = p_cert_type)
             ORDER BY device_id, res_id
             FOR UPDATE
    LOOP
        PERFORM fn_lock_device(r.device_id);
        UPDATE reservation SET status = 'revoked', cancel_reason = '操作资质被吊销' WHERE res_id = r.res_id;
        PERFORM fn_promote_waitlist(r.device_id, r.period);
        v_count := v_count + 1;
    END LOOP;
    PERFORM fn_notify(p_user, 'cert', '操作证被吊销',
        format('你的 %s 已被吊销，原因：%s。相关的 %s 个未开始预约已撤销。',
               (SELECT name FROM cert_type WHERE cert_type_id = p_cert_type), btrim(p_reason), v_count));
    RETURN v_count;
END $$;

-- ---------------------------------------------------------------------
-- 违规记录、申诉与暂停资格
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sp_record_violation(p_actor int, p_user int, p_res bigint, p_type text,
                                               p_points int, p_desc text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
    u      app_user;
    r      reservation;
    v_type violation_type;
    v_id   bigint;
BEGIN
    PERFORM fn_lock_schedule(true);
    u := fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    SELECT * INTO v_type FROM violation_type WHERE code = p_type;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR400', '违规类型不存在');
    END IF;
    IF p_desc IS NULL OR length(btrim(p_desc)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写违规说明');
    END IF;
    IF p_res IS NOT NULL THEN
        SELECT * INTO r FROM reservation WHERE res_id = p_res;
        IF NOT FOUND THEN
            PERFORM fn_fail('LR404', '预约不存在');
        END IF;
        IF r.user_id <> p_user THEN
            PERFORM fn_fail('LR400', '违规用户与预约人不一致');
        END IF;
        IF NOT fn_can_manage_device(p_actor, r.device_id) THEN
            PERFORM fn_fail('LR403', '只能对自己负责的实验室的预约记录违规');
        END IF;
    ELSIF u.role <> 'sys_admin' THEN
        PERFORM fn_fail('LR403', '不关联预约的违规只能由系统管理员记录');
    END IF;
    BEGIN
        INSERT INTO violation (user_id, res_id, vio_type, points, description, recorded_by, created_at)
        VALUES (p_user, p_res, p_type, COALESCE(p_points, v_type.default_points), btrim(p_desc),
                p_actor, fn_now())
        RETURNING vio_id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        PERFORM fn_fail('LR409', '这次预约已经记录过同类违规');
    END;
    PERFORM fn_notify(p_user, 'violation', '新的违规记录',
        format('你被记录违规：%s（%s 分）。如有异议可在 %s 天内申诉。',
               v_type.name, COALESCE(p_points, v_type.default_points), fn_param_int('appeal_days')), p_res);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION sp_appeal_violation(p_actor int, p_vio bigint, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v violation;
BEGIN
    PERFORM fn_lock_schedule(true);
    PERFORM fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    SELECT * INTO v FROM violation WHERE vio_id = p_vio FOR UPDATE;
    IF NOT FOUND OR v.user_id <> p_actor THEN
        PERFORM fn_fail('LR404', '违规记录不存在');
    END IF;
    IF v.status <> 'valid' OR v.appealed_at IS NOT NULL THEN
        PERFORM fn_fail('LR409', '每条违规只能申诉一次');
    END IF;
    IF fn_now() > v.created_at + make_interval(days => fn_param_int('appeal_days')) THEN
        PERFORM fn_fail('LR409', format('已超过 %s 天申诉期', fn_param_int('appeal_days')));
    END IF;
    IF p_reason IS NULL OR length(btrim(p_reason)) < 5 THEN
        PERFORM fn_fail('LR400', '申诉理由不少于 5 个字');
    END IF;
    UPDATE violation SET status = 'appealing', appeal_reason = btrim(p_reason), appealed_at = fn_now()
    WHERE vio_id = p_vio;
END $$;

CREATE OR REPLACE FUNCTION sp_handle_appeal(p_actor int, p_vio bigint, p_accept boolean, p_comment text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    u app_user;
    v violation;
BEGIN
    PERFORM fn_lock_schedule(true);
    u := fn_require_user(p_actor);
    PERFORM fn_set_actor(p_actor);
    SELECT * INTO v FROM violation WHERE vio_id = p_vio FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '违规记录不存在');
    END IF;
    IF NOT (u.role = 'sys_admin'
            OR (v.res_id IS NOT NULL AND fn_can_manage_device(p_actor,
                    (SELECT device_id FROM reservation WHERE res_id = v.res_id)))) THEN
        PERFORM fn_fail('LR403', '无权处理这条申诉');
    END IF;
    IF v.status <> 'appealing' THEN
        PERFORM fn_fail('LR409', '该记录不在申诉中');
    END IF;
    IF p_comment IS NULL OR length(btrim(p_comment)) = 0 THEN
        PERFORM fn_fail('LR400', '请填写处理意见');
    END IF;
    UPDATE violation
    SET status = CASE WHEN p_accept THEN 'revoked'::vio_status ELSE 'valid'::vio_status END,
        handled_by = p_actor, handled_at = fn_now(), handle_comment = btrim(p_comment)
    WHERE vio_id = p_vio;
    PERFORM fn_notify(v.user_id, 'violation', CASE WHEN p_accept THEN '申诉成功' ELSE '申诉被驳回' END,
        format('你对"%s"的申诉%s：%s', v.description,
               CASE WHEN p_accept THEN '已通过，该记录已撤销' ELSE '未通过' END, btrim(p_comment)), v.res_id);
END $$;

-- 违规分变化后重新判断是否暂停预约资格（由违规表触发器调用）
CREATE OR REPLACE FUNCTION fn_recheck_suspension(p_user int, p_vio bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    v_points int;
    v_susp   user_suspension;
BEGIN
    PERFORM fn_lock_schedule(true);
    -- 同一用户的暂停判断串行化，避免两条违规同时写入时都以为"尚未暂停"
    PERFORM pg_advisory_xact_lock(3, p_user);
    SELECT COALESCE(sum(points), 0) INTO v_points FROM violation
    WHERE user_id = p_user AND status <> 'revoked'
      AND created_at > v_now - make_interval(days => fn_param_int('violation_window_days'));
    SELECT * INTO v_susp FROM user_suspension
    WHERE user_id = p_user AND lifted_at IS NULL AND upper(period) > v_now
    ORDER BY upper(period) DESC LIMIT 1;

    IF v_points >= fn_param_int('suspend_threshold') AND v_susp.susp_id IS NULL THEN
        INSERT INTO user_suspension (user_id, period, reason, trigger_vio_id, created_at)
        VALUES (p_user, tstzrange(v_now, v_now + make_interval(days => fn_param_int('suspend_days')), '[)'),
                format('%s 天内违规累计 %s 分，达到 %s 分的暂停线',
                       fn_param_int('violation_window_days'), v_points, fn_param_int('suspend_threshold')),
                p_vio, v_now);
    ELSIF v_points < fn_param_int('suspend_threshold') AND v_susp.susp_id IS NOT NULL
          AND v_susp.trigger_vio_id IS NOT NULL THEN
        -- 申诉成功后分数回落到暂停线以下：解除系统自动产生的暂停
        UPDATE user_suspension SET lifted_at = v_now, lifted_by = fn_actor()
        WHERE susp_id = v_susp.susp_id;
        PERFORM fn_notify(p_user, 'suspension', '预约资格已恢复', '违规分已回落到暂停线以下，预约资格已恢复。');
    END IF;
END $$;

CREATE OR REPLACE FUNCTION sp_lift_suspension(p_actor int, p_susp bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    u app_user;
    s user_suspension;
BEGIN
    PERFORM fn_lock_schedule(true);
    u := fn_require_user(p_actor);
    IF u.role <> 'sys_admin' THEN
        PERFORM fn_fail('LR403', '只有系统管理员可以解除暂停');
    END IF;
    SELECT * INTO s FROM user_suspension WHERE susp_id = p_susp FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '暂停记录不存在');
    END IF;
    IF s.lifted_at IS NOT NULL OR upper(s.period) <= fn_now() THEN
        PERFORM fn_fail('LR409', '该暂停已结束');
    END IF;
    UPDATE user_suspension SET lifted_at = fn_now(), lifted_by = p_actor WHERE susp_id = p_susp;
    PERFORM fn_notify(s.user_id, 'suspension', '预约资格已恢复', '管理员已解除你的预约资格暂停。');
END $$;

-- 刷新统计物化视图（过程，用 CALL 调用）
CREATE OR REPLACE PROCEDURE sp_refresh_stats()
LANGUAGE plpgsql AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_device_daily_usage;
END $$;

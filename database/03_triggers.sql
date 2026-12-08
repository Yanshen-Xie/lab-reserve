-- =====================================================================
-- 03_triggers.sql：触发器
--   1. 预约状态机校验 + 状态流转日志
--   2. 设备状态机校验 + 状态日志 + 设备停用时撤销后续预约
--   3. 违规分变化 -> 自动暂停/恢复预约资格；暂停生效 -> 撤销暂停期内的预约
--   4. 跨表完整性：实验室负责人角色、证书等级上限
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. 预约
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_reservation_state() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status NOT IN ('pending', 'approved', 'offered') THEN
            RAISE EXCEPTION USING ERRCODE = 'LR409',
                MESSAGE = format('新预约的初始状态不能是 %s', NEW.status);
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT EXISTS (SELECT 1 FROM res_status_transition
                       WHERE from_status = OLD.status AND to_status = NEW.status) THEN
            RAISE EXCEPTION USING ERRCODE = 'LR409',
                MESSAGE = format('预约状态不能从 %s 变为 %s', OLD.status, NEW.status);
        END IF;
    END IF;
    -- 预约的设备、预约人和时段一经创建不可修改，要改只能取消重约
    IF NEW.device_id <> OLD.device_id OR NEW.user_id <> OLD.user_id OR NEW.period <> OLD.period
       OR NEW.wait_id IS DISTINCT FROM OLD.wait_id THEN
        RAISE EXCEPTION USING ERRCODE = 'LR409', MESSAGE = '预约的设备、预约人和时段不能修改';
    END IF;
    NEW.updated_at := fn_now();
    RETURN NEW;
END $$;

CREATE TRIGGER reservation_state
    BEFORE INSERT OR UPDATE ON reservation
    FOR EACH ROW EXECUTE FUNCTION trg_reservation_state();

CREATE OR REPLACE FUNCTION trg_reservation_log() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_note text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_note := CASE NEW.status WHEN 'offered' THEN '候补顺延，等待确认'
                                  WHEN 'pending' THEN '提交预约，等待审批'
                                  ELSE '提交预约，自动确认' END;
        INSERT INTO reservation_log (res_id, from_status, to_status, changed_by, changed_at, note)
        VALUES (NEW.res_id, NULL, NEW.status, fn_actor(), fn_now(), v_note);
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
        -- 每个结束或接受候补名额的入口均同步队列，包含吊销、暂停和规则变更。
        IF OLD.status = 'offered' AND NEW.wait_id IS NOT NULL THEN
            UPDATE waitlist_entry
            SET status = CASE
                    WHEN NEW.status IN ('pending', 'approved', 'in_use', 'completed') THEN 'accepted'::wait_status
                    WHEN NEW.status = 'expired' THEN 'expired'::wait_status
                    WHEN NEW.status = 'cancelled' AND fn_actor() = NEW.user_id THEN 'declined'::wait_status
                    ELSE 'cancelled'::wait_status END,
                closed_at = fn_now()
            WHERE wait_id = NEW.wait_id;
        END IF;
        SELECT description INTO v_note FROM res_status_transition
        WHERE from_status = OLD.status AND to_status = NEW.status;
        IF NEW.status IN ('cancelled', 'revoked', 'expired') AND NEW.cancel_reason IS NOT NULL THEN
            v_note := v_note || '：' || NEW.cancel_reason;
        ELSIF NEW.status = 'rejected' AND NEW.review_comment IS NOT NULL THEN
            v_note := v_note || '：' || NEW.review_comment;
        END IF;
        INSERT INTO reservation_log (res_id, from_status, to_status, changed_by, changed_at, note)
        VALUES (NEW.res_id, OLD.status, NEW.status, fn_actor(), fn_now(), left(v_note, 200));
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER reservation_log
    AFTER INSERT OR UPDATE OF status ON reservation
    FOR EACH ROW EXECUTE FUNCTION trg_reservation_log();

-- ---------------------------------------------------------------------
-- 2. 设备状态
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_device_status_check() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM device_status_transition
                   WHERE from_status = OLD.status AND to_status = NEW.status) THEN
        RAISE EXCEPTION USING ERRCODE = 'LR409',
            MESSAGE = format('设备状态不能从 %s 变为 %s', OLD.status, NEW.status);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER device_status_check
    BEFORE UPDATE OF status ON device
    FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
    EXECUTE FUNCTION trg_device_status_check();

CREATE OR REPLACE FUNCTION trg_device_status_after() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_now    timestamptz := fn_now();
    v_reason text := NULLIF(current_setting('app.status_reason', true), '');
    r        reservation;
    v_label  text;
BEGIN
    INSERT INTO device_status_log (device_id, from_status, to_status, changed_by, changed_at, reason)
    VALUES (NEW.device_id, OLD.status, NEW.status, fn_actor(), v_now, v_reason);

    IF NEW.status IN ('maintenance', 'fault', 'retired') THEN
        v_label := CASE NEW.status WHEN 'maintenance' THEN '维护' WHEN 'fault' THEN '故障' ELSE '停用' END;
        -- 状态持续多久无法预知，撤销所有尚未开始的占用预约（不计违规）
        FOR r IN SELECT * FROM reservation
                 WHERE device_id = NEW.device_id AND lower(period) > v_now
                   AND status IN ('pending', 'offered', 'approved')
                 FOR UPDATE
        LOOP
            UPDATE reservation
            SET status = 'revoked', cancel_reason = format('设备%s：%s', v_label, COALESCE(v_reason, '无'))
            WHERE res_id = r.res_id;
            IF r.status = 'offered' THEN
                UPDATE waitlist_entry SET status = 'cancelled', closed_at = v_now WHERE wait_id = r.wait_id;
            END IF;
            PERFORM fn_notify(r.user_id, 'revoked', '预约因设备' || v_label || '被撤销',
                format('%s 进入%s状态，你在 %s 的预约已撤销，不计违规。',
                       NEW.name, v_label, fn_fmt_range(r.period)), r.res_id);
        END LOOP;
        UPDATE waitlist_entry SET status = 'cancelled', closed_at = v_now
        WHERE device_id = NEW.device_id AND status = 'waiting';
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER device_status_after
    AFTER UPDATE OF status ON device
    FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
    EXECUTE FUNCTION trg_device_status_after();

-- 新设备入库时写一条初始状态日志
CREATE OR REPLACE FUNCTION trg_device_insert_log() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO device_status_log (device_id, from_status, to_status, changed_by, changed_at, reason)
    VALUES (NEW.device_id, NULL, NEW.status, fn_actor(), fn_now(), '设备入库');
    RETURN NULL;
END $$;

CREATE TRIGGER device_insert_log
    AFTER INSERT ON device
    FOR EACH ROW EXECUTE FUNCTION trg_device_insert_log();

-- ---------------------------------------------------------------------
-- 3. 违规与暂停
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_violation_after() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fn_recheck_suspension(NEW.user_id, NEW.vio_id);
    RETURN NULL;
END $$;

CREATE TRIGGER violation_after_insert
    AFTER INSERT ON violation
    FOR EACH ROW EXECUTE FUNCTION trg_violation_after();

CREATE TRIGGER violation_after_status
    AFTER UPDATE OF status ON violation
    FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
    EXECUTE FUNCTION trg_violation_after();

CREATE OR REPLACE FUNCTION trg_suspension_after_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_now timestamptz := fn_now();
    r     reservation;
    n     int := 0;
BEGIN
    -- 撤销暂停期内开始的未开始预约，并释放给候补
    FOR r IN SELECT * FROM reservation
             WHERE user_id = NEW.user_id AND status IN ('pending', 'offered', 'approved')
               AND lower(period) > v_now AND lower(period) < upper(NEW.period)
             ORDER BY device_id, res_id
             FOR UPDATE
    LOOP
        PERFORM fn_lock_device(r.device_id);
        UPDATE reservation SET status = 'revoked', cancel_reason = '预约资格被暂停' WHERE res_id = r.res_id;
        IF r.status = 'offered' THEN
            UPDATE waitlist_entry SET status = 'cancelled', closed_at = v_now WHERE wait_id = r.wait_id;
        END IF;
        PERFORM fn_promote_waitlist(r.device_id, r.period);
        n := n + 1;
    END LOOP;
    UPDATE waitlist_entry SET status = 'cancelled', closed_at = v_now
    WHERE user_id = NEW.user_id AND status = 'waiting';
    PERFORM fn_notify(NEW.user_id, 'suspension', '预约资格已暂停',
        format('%s。暂停至 %s，期间的 %s 个预约已撤销。', NEW.reason, fn_fmt(upper(NEW.period)), n));
    RETURN NULL;
END $$;

CREATE TRIGGER suspension_after_insert
    AFTER INSERT ON user_suspension
    FOR EACH ROW EXECUTE FUNCTION trg_suspension_after_insert();

-- ---------------------------------------------------------------------
-- 4. 跨表完整性
-- ---------------------------------------------------------------------
-- 实验室负责人必须是设备管理员或系统管理员
CREATE OR REPLACE FUNCTION trg_lab_manager_role() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM app_user
                   WHERE user_id = NEW.manager_id AND role IN ('lab_admin', 'sys_admin')) THEN
        RAISE EXCEPTION USING ERRCODE = 'LR400', MESSAGE = '实验室负责人必须是设备管理员';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER lab_manager_role
    BEFORE INSERT OR UPDATE OF manager_id ON lab
    FOR EACH ROW EXECUTE FUNCTION trg_lab_manager_role();

-- 仍在负责实验室的管理员不能被改成普通角色
CREATE OR REPLACE FUNCTION trg_user_role_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.role NOT IN ('lab_admin', 'sys_admin')
       AND EXISTS (SELECT 1 FROM lab WHERE manager_id = NEW.user_id) THEN
        RAISE EXCEPTION USING ERRCODE = 'LR409', MESSAGE = '该用户仍是实验室负责人，请先移交实验室';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER user_role_guard
    BEFORE UPDATE OF role ON app_user
    FOR EACH ROW WHEN (NEW.role IS DISTINCT FROM OLD.role)
    EXECUTE FUNCTION trg_user_role_guard();

-- 设备要求的证书等级、申请的目标等级、持有的等级都不能超过该类证的最高等级
CREATE OR REPLACE FUNCTION trg_cert_level_cap() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_max   smallint;
    v_level smallint;
BEGIN
    SELECT max_level INTO v_max FROM cert_type WHERE cert_type_id = NEW.cert_type_id;
    -- 三张表的等级列名不同，分支里分别取（PL/pgSQL 只在执行到时才解析字段）
    IF TG_TABLE_NAME = 'device_requirement' THEN
        v_level := NEW.min_level;
    ELSIF TG_TABLE_NAME = 'cert_application' THEN
        v_level := NEW.target_level;
    ELSE
        v_level := NEW.level;
    END IF;
    IF v_level > v_max THEN
        RAISE EXCEPTION USING ERRCODE = 'LR400', MESSAGE = format('等级 %s 超过该类证的最高等级 %s', v_level, v_max);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER device_requirement_level BEFORE INSERT OR UPDATE ON device_requirement
    FOR EACH ROW EXECUTE FUNCTION trg_cert_level_cap();
CREATE TRIGGER cert_application_level BEFORE INSERT OR UPDATE ON cert_application
    FOR EACH ROW EXECUTE FUNCTION trg_cert_level_cap();
CREATE TRIGGER user_cert_level BEFORE INSERT OR UPDATE ON user_cert
    FOR EACH ROW EXECUTE FUNCTION trg_cert_level_cap();

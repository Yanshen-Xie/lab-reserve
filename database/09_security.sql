-- =====================================================================
-- 09_security.sql：最小权限授权（由库的所有者 labres 执行）
-- 原则：
--   1. 应用账号对业务表只有 SELECT；预约、候补、违规、暂停、资质、各类日志的写入
--      只能通过存储过程完成，存储过程以所有者身份执行（SECURITY DEFINER）。
--   2. 设备档案、用户档案、字典、参数等管理数据允许直接维护，但用列级权限排除
--      设备的 status 列，状态变更必须走 sp_set_device_status（触发状态机与日志）。
--   3. 内部工具函数（写通知、候补顺延、暂停判断等）对 PUBLIC 收回执行权限。
-- =====================================================================

-- 业务过程和触发器函数以所有者身份执行，固定 search_path 防止被同名对象劫持
DO $$
DECLARE f record;
BEGIN
    FOR f IN
        SELECT p.oid::regprocedure AS sig, p.prokind
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND (p.proname LIKE 'sp\_%' OR p.proname LIKE 'trg\_%'
               OR p.proname IN ('fn_promote_waitlist', 'fn_notify', 'fn_recheck_suspension'))
    LOOP
        EXECUTE format('ALTER %s %s SECURITY DEFINER SET search_path = public, pg_temp',
                       CASE f.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, f.sig);
    END LOOP;
END $$;

-- 内部函数不允许应用直接调用
REVOKE EXECUTE ON FUNCTION fn_notify(int, text, text, text, bigint) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION fn_promote_waitlist(int, tstzrange) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION fn_recheck_suspension(int, bigint) FROM PUBLIC;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM labres_app;
GRANT USAGE ON SCHEMA public TO labres_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO labres_app;            -- 含视图和物化视图

-- 设备档案：可以新建、修改除状态以外的字段；参数、资质要求、开放时间整体替换
GRANT INSERT ON device TO labres_app;
GRANT UPDATE (asset_no, name, model, manufacturer, category_id, lab_id, needs_approval, slot_step_min,
              min_slot_min, max_slot_min, max_advance_days, purchase_value, purchase_date, description)
    ON device TO labres_app;
GRANT INSERT, UPDATE, DELETE ON device_param, device_requirement, device_open_hours TO labres_app;

-- 用户档案、字典与参数
GRANT INSERT ON app_user TO labres_app;
GRANT UPDATE (name, role, dept_id, email, phone, is_active, password_hash) ON app_user TO labres_app;
GRANT INSERT, UPDATE ON lab, device_category, cert_type, department TO labres_app;
GRANT UPDATE (param_value) ON sys_param TO labres_app;
GRANT UPDATE (is_read) ON notification TO labres_app;

-- 新建上述记录需要用到的序列
GRANT USAGE ON SEQUENCE device_device_id_seq, app_user_user_id_seq, lab_lab_id_seq,
    device_category_category_id_seq, cert_type_cert_type_id_seq, department_dept_id_seq TO labres_app;

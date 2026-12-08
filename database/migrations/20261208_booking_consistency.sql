-- 现有数据库升级。先停止应用并备份，再以数据库所有者执行本文件。
-- 不重建表、不删除预约记录；同设备多条使用中记录须先人工核对签退。
\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(4, 0);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM reservation WHERE status='in_use' GROUP BY device_id HAVING count(*) > 1) THEN
        RAISE EXCEPTION '同一设备存在多条使用中记录，请先核对实际使用者并签退，再执行升级';
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reservation_device_in_use
    ON reservation (device_id) WHERE status='in_use';
CREATE UNIQUE INDEX IF NOT EXISTS uq_reservation_id_user ON reservation (res_id,user_id);
ALTER TABLE violation DROP CONSTRAINT IF EXISTS violation_res_id_fkey;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='violation'::regclass
                   AND conname='violation_reservation_user_fkey') THEN
        ALTER TABLE violation ADD CONSTRAINT violation_reservation_user_fkey
            FOREIGN KEY (res_id,user_id) REFERENCES reservation(res_id,user_id);
    END IF;
END $$;

\ir ../02_functions.sql
DROP TRIGGER IF EXISTS reservation_state ON reservation;
DROP TRIGGER IF EXISTS reservation_log ON reservation;
DROP TRIGGER IF EXISTS device_status_check ON device;
DROP TRIGGER IF EXISTS device_status_after ON device;
DROP TRIGGER IF EXISTS device_insert_log ON device;
DROP TRIGGER IF EXISTS violation_after_insert ON violation;
DROP TRIGGER IF EXISTS violation_after_status ON violation;
DROP TRIGGER IF EXISTS suspension_after_insert ON user_suspension;
DROP TRIGGER IF EXISTS lab_manager_role ON lab;
DROP TRIGGER IF EXISTS user_role_guard ON app_user;
DROP TRIGGER IF EXISTS device_requirement_level ON device_requirement;
DROP TRIGGER IF EXISTS cert_application_level ON cert_application;
DROP TRIGGER IF EXISTS user_cert_level ON user_cert;
\ir ../03_triggers.sql
\ir ../09_security.sql

UPDATE waitlist_entry w
SET status=CASE
        WHEN r.status IN ('pending','approved','in_use','completed') THEN 'accepted'::wait_status
        WHEN r.status='expired' THEN 'expired'::wait_status
        WHEN r.status='cancelled' THEN 'declined'::wait_status
        ELSE 'cancelled'::wait_status END,
    closed_at=fn_now()
FROM reservation r WHERE r.wait_id=w.wait_id AND w.status='offered' AND r.status<>'offered';

UPDATE cert_application a
SET status='withdrawn', review_comment='原操作证已吊销，请从初级重新申请'
WHERE a.status='pending' AND EXISTS (
    SELECT 1 FROM user_cert c WHERE c.user_id=a.user_id AND c.cert_type_id=a.cert_type_id AND c.status='revoked');

DO $$
DECLARE m int; d record;
BEGIN
    SELECT user_id INTO m FROM app_user WHERE role='sys_admin' AND is_active ORDER BY user_id LIMIT 1;
    IF m IS NULL THEN
        RAISE EXCEPTION '升级需存在有效系统管理员，以记录规则复核的操作人';
    END IF;
    FOR d IN SELECT device_id FROM device ORDER BY device_id LOOP
        PERFORM sp_revalidate_device(m,d.device_id);
    END LOOP;
END $$;
COMMIT;

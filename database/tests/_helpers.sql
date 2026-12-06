-- 测试辅助函数：放在事务内临时建立的 t 模式里，测试结束整体回滚，不留痕迹
CREATE SCHEMA t;

-- 按学号/工号取用户编号、按资产号取设备编号
CREATE FUNCTION t.uid(p_account text) RETURNS int LANGUAGE sql STABLE AS
$$ SELECT user_id FROM app_user WHERE account = p_account $$;
CREATE FUNCTION t.dev(p_asset text) RETURNS int LANGUAGE sql STABLE AS
$$ SELECT device_id FROM device WHERE asset_no = p_asset $$;

-- 测试时钟：以"两周后的周一"为第 0 天，t.ts(1, '10:00') 表示第 1 天（周二）10:00
CREATE FUNCTION t.ts(p_day int, p_hhmm text) RETURNS timestamptz LANGUAGE sql STABLE AS
$$ SELECT ((date_trunc('week', now() AT TIME ZONE fn_tz())::date + 14 + p_day) + p_hhmm::time) AT TIME ZONE fn_tz() $$;
CREATE FUNCTION t.at(p_day int, p_hhmm text) RETURNS void LANGUAGE sql AS
$$ SELECT set_config('app.fake_now', t.ts(p_day, p_hhmm)::text, true) $$;

-- 断言
CREATE FUNCTION t.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_cond IS TRUE THEN
        RAISE NOTICE 'PASS %', p_name;
    ELSE
        RAISE EXCEPTION 'FAIL %', p_name;
    END IF;
END $$;

CREATE FUNCTION t.eq(p_actual anyelement, p_expect anyelement, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_actual IS NOT DISTINCT FROM p_expect THEN
        RAISE NOTICE 'PASS %（= %）', p_name, p_actual;
    ELSE
        RAISE EXCEPTION 'FAIL %：期望 %，实际 %', p_name, p_expect, p_actual;
    END IF;
END $$;

-- 期望语句抛出指定 SQLSTATE（可选：消息里包含指定文字）
CREATE FUNCTION t.throws(p_sql text, p_code text, p_name text, p_msg text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_msg   text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        v_state := SQLSTATE;
        v_msg := SQLERRM;
    END;
    IF v_state IS NULL THEN
        RAISE EXCEPTION 'FAIL %：期望报错 %，实际执行成功', p_name, p_code;
    ELSIF v_state <> p_code THEN
        RAISE EXCEPTION 'FAIL %：期望 %，实际 %（%）', p_name, p_code, v_state, v_msg;
    ELSIF p_msg IS NOT NULL AND position(p_msg IN v_msg) = 0 THEN
        RAISE EXCEPTION 'FAIL %：错误信息应包含"%"，实际"%"', p_name, p_msg, v_msg;
    END IF;
    RAISE NOTICE 'PASS %（%：%）', p_name, v_state, v_msg;
END $$;

-- 常用：以某人身份预约，返回预约号
CREATE FUNCTION t.book(p_account text, p_asset text, p_day int, p_from text, p_to text) RETURNS bigint
LANGUAGE sql AS $$
    SELECT sp_create_reservation(t.uid(p_account), t.dev(p_asset), t.ts(p_day, p_from), t.ts(p_day, p_to), '测试用途')
$$;

-- 生成调用预约过程的 SQL 文本，供 t.throws 使用
CREATE FUNCTION t.book_sql(p_account text, p_asset text, p_day int, p_from text, p_to text,
                           p_purpose text DEFAULT '测试用途') RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT format('SELECT sp_create_reservation(%s, %s, %L, %L, %L)', t.uid(p_account), t.dev(p_asset),
                  t.ts(p_day, p_from), t.ts(p_day, p_to), p_purpose)
$$;

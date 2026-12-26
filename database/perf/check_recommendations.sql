\set ON_ERROR_STOP on
-- 在导入 --seed 的隔离测试库中使用 psql -f 执行，临时对象和样例改动全部回滚。
BEGIN;
\ir ../tests/_helpers.sql
SELECT t.at(0, '08:00');
SELECT t.book('24310102','ATC-EM-0001',1,'10:00','11:00');
INSERT INTO device_downtime(device_id,period,reason,created_by)
SELECT t.dev('ATC-EM-0001'), tstzrange(t.ts(i,'13:07'),t.ts(i,'14:13')), '测试校准',t.uid('lab_chen')
FROM generate_series(0,5) i;

-- 复用相同的业务边界和评分表达式，对照函数逐一遍历每个空档内所有对齐起点。
DO $$
DECLARE
    source text := pg_get_functiondef('fn_recommend_slots(int,int,int)'::regprocedure);
    endpoints text := '(VALUES (first_at), (last_at), (lo + min_length), (hi - duration - min_length))';
BEGIN
    IF position(endpoints IN source) = 0 THEN
        RAISE EXCEPTION '推荐实现已变更，请重新核对对照查询';
    END IF;
    source := replace(source, 'public.fn_recommend_slots(', 't.exhaustive(');
    IF position('t.exhaustive(' IN source) = 0 THEN RAISE EXCEPTION '无法创建对照函数'; END IF;
    EXECUTE replace(source, endpoints, 'generate_series(first_at, last_at, step_size)');
END $$;

DO $$
DECLARE
    who int := t.uid('24310101');
    dev int := t.dev('ATC-EM-0001');
    step_min int;
    length_min int;
    i int;
    actual jsonb;
    expected jsonb;
    checked int := 0;
    nonempty int := 0;
BEGIN
    FOREACH step_min IN ARRAY ARRAY[15,30,60] LOOP
        UPDATE device SET slot_step_min=step_min WHERE device_id=dev;
        FOR i IN 0..19 LOOP
            PERFORM t.at(0, to_char(time '08:00' + i * interval '17 minutes','HH24:MI'));
            UPDATE user_cert SET issued_at=t.ts(0,'08:00') + i * interval '23 minutes',
                expires_at=t.ts(0,'09:00') + i * interval '7 hours' WHERE user_id=who;
            FOR length_min IN 60..240 BY step_min LOOP
                SELECT jsonb_agg(s ORDER BY start_at) INTO actual FROM fn_recommend_slots(who,dev,length_min) s;
                SELECT jsonb_agg(s ORDER BY start_at) INTO expected FROM t.exhaustive(who,dev,length_min) s;
                IF actual IS DISTINCT FROM expected THEN
                    RAISE EXCEPTION 'step %, case %, duration %, got %, expected %',step_min,i,length_min,actual,expected;
                END IF;
                checked := checked+1;
                IF actual IS NOT NULL THEN nonempty := nonempty+1; END IF;
            END LOOP;
        END LOOP;
    END LOOP;
    RAISE NOTICE '相同结果 % 组，其中非空 % 组',checked,nonempty;
END $$;

-- 同一连接内交替执行，先预热，记录每次 50 次完整查询的平均耗时。
SELECT t.at(0,'08:00');
UPDATE device SET slot_step_min=15 WHERE device_id=t.dev('ATC-EM-0001');
UPDATE user_cert SET issued_at=fn_now(), expires_at=fn_now()+interval '10 days' WHERE user_id=t.uid('24310101');
CREATE TEMP TABLE measurements(method text, trial int, ms numeric);
DO $$
DECLARE
    who int := t.uid('24310101');
    dev int := t.dev('ATC-EM-0001');
    started timestamptz;
BEGIN
    FOR i IN 0..7 LOOP
        started := clock_timestamp();
        FOR j IN 1..50 LOOP PERFORM * FROM t.exhaustive(who,dev,60); END LOOP;
        INSERT INTO measurements VALUES ('枚举',i,extract(epoch FROM clock_timestamp()-started)*1000/50);
        started := clock_timestamp();
        FOR j IN 1..50 LOOP PERFORM * FROM fn_recommend_slots(who,dev,60); END LOOP;
        INSERT INTO measurements VALUES ('端点',i,extract(epoch FROM clock_timestamp()-started)*1000/50);
    END LOOP;
END $$;
SELECT method, round((percentile_cont(0.5) WITHIN GROUP (ORDER BY ms))::numeric,4) AS median_ms,
       array_agg(round(ms,4) ORDER BY trial) AS trials_ms
FROM measurements WHERE trial>0 GROUP BY method;
ROLLBACK;

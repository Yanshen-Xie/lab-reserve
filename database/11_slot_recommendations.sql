-- 按天选择最少产生短碎片的起点，同分取较早者。查询不持有预约锁。
CREATE OR REPLACE FUNCTION fn_recommend_slots(p_user int, p_device int, p_minutes int)
RETURNS TABLE (start_at timestamptz, end_at timestamptz, lost_minutes int)
LANGUAGE plpgsql STABLE AS $$
DECLARE
    dev device;
    clock_at timestamptz := fn_now();
    today date := (clock_at AT TIME ZONE fn_tz())::date;
    step_size interval;
    duration interval;
    min_length interval;
    valid_from timestamptz;
    valid_until timestamptz;
BEGIN
    PERFORM fn_require_user(p_user);
    SELECT * INTO dev FROM device WHERE device_id = p_device;
    IF NOT FOUND THEN
        PERFORM fn_fail('LR404', '设备不存在');
    END IF;
    IF p_minutes IS NULL OR p_minutes NOT BETWEEN dev.min_slot_min AND dev.max_slot_min
        OR p_minutes % dev.slot_step_min <> 0 THEN
        PERFORM fn_fail('LR400', '预约时长须符合设备的时长范围和步长');
    END IF;
    IF dev.status <> 'available' OR fn_is_suspended(p_user, clock_at) OR
        (SELECT count(*) FROM reservation WHERE user_id = p_user
         AND status IN ('pending','offered','approved') AND upper(period) > clock_at)
        >= fn_param_int('max_active_reservations') THEN
        RETURN;
    END IF;

    -- 每一类必需证书均须覆盖整个使用时段，取有效期的交集。
    SELECT max(c.issued_at), min(c.expires_at) INTO valid_from, valid_until
    FROM device_requirement r LEFT JOIN user_cert c
      ON c.cert_type_id = r.cert_type_id AND c.user_id = p_user
     AND c.status = 'valid' AND c.level >= r.min_level
    WHERE r.device_id = p_device
    HAVING count(*) = count(c.user_id);
    IF NOT FOUND THEN RETURN; END IF;

    step_size := make_interval(mins => dev.slot_step_min);
    duration := make_interval(mins => p_minutes);
    min_length := make_interval(mins => dev.min_slot_min);
    RETURN QUERY
    WITH days AS (
        SELECT today + i AS day, (today + i)::timestamp AT TIME ZONE fn_tz() AS midnight
        FROM generate_series(0, least(6, dev.max_advance_days)) i
    ), gaps AS MATERIALIZED (
        -- 空档向内对齐，当前时刻本身不能下单。设备可复用的余量独立于个人证书。
        SELECT day, midnight,
               date_bin(step_size, greatest(lower(slot), clock_at + interval '1 microsecond')
                        - interval '1 microsecond', midnight) + step_size AS lo,
               date_bin(step_size, upper(slot), midnight) AS hi
        FROM days CROSS JOIN LATERAL fn_device_free_slots(p_device, day) slot
    ), bounds AS (
        SELECT day, lo, hi,
               greatest(lo, date_bin(step_size, valid_from - interval '1 microsecond', midnight) + step_size) AS first_at,
               date_bin(step_size, least(hi - duration, valid_until - duration,
                       clock_at + make_interval(days => dev.max_advance_days)), midnight) AS last_at
        FROM gaps
    ), candidates AS (
        -- 两侧余量损失分段线性，最小值只需检查可行端点和两侧刚好可再预约的分界。
        SELECT day, t,
            CASE WHEN t - lo < min_length THEN t - lo ELSE interval '0' END +
            CASE WHEN hi - t - duration < min_length THEN hi - t - duration ELSE interval '0' END AS loss
        FROM bounds CROSS JOIN LATERAL
            (VALUES (first_at), (last_at), (lo + min_length), (hi - duration - min_length)) AS choices(t)
        WHERE t BETWEEN first_at AND last_at
    )
    SELECT DISTINCT ON (day) t, t + duration, (extract(epoch FROM loss) / 60)::int
    FROM candidates ORDER BY day, loss, t LIMIT 3;
END $$;

COMMENT ON FUNCTION fn_recommend_slots(int,int,int) IS '近七天按日推荐，先最小化不可复用的对齐余量，再选择较早起点';

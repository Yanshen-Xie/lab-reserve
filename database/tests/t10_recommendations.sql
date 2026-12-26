SELECT t.at(0, '08:00');
DO $$
DECLARE
    who int := t.uid('24310101');
    dev int := t.dev('ATC-EM-0001');
    first_slot timestamptz;
    held bigint;
BEGIN
    SELECT min(start_at) INTO first_slot FROM fn_recommend_slots(who, dev, 60);
    PERFORM t.eq(first_slot, t.ts(0,'08:30'), '整点当前时刻排除，下一步长可选');
    PERFORM t.eq((SELECT count(*) FROM fn_recommend_slots(who,dev,60)), 3::bigint, '最多三个不同日期');
    PERFORM t.eq((SELECT count(*) FROM fn_recommend_slots(t.uid('24310103'),dev,60)), 0::bigint, '低等级证书不推荐');
    PERFORM t.throws(format('SELECT fn_recommend_slots(%s,%s,65)',who,dev),'LR400','非对齐时长');
    held := t.book('24310102','ATC-EM-0001',0,'10:00','11:00');
    PERFORM t.eq((SELECT min(start_at) FROM fn_recommend_slots(who,dev,60)), t.ts(0,'11:00'),
                 '优先选择不产生30分钟碎片的空档');
    PERFORM t.eq((SELECT min(start_at) FROM fn_recommend_slots(who,dev,90)), first_slot,
                 '90分钟恰好填满，允许端点相接');
    PERFORM t.throws(t.book_sql('24310101','ATC-EM-0001',0,'09:30','10:30'), 'LR409', '推荐查询不绕过并发冲突');
    PERFORM sp_cancel_reservation(t.uid('24310102'),held);
    UPDATE user_cert SET expires_at=t.ts(0,'09:30') WHERE user_id=who;
    PERFORM t.eq((SELECT min(start_at) FROM fn_recommend_slots(who,dev,60)), first_slot,
                 '证书允许恰好到期结束');
    PERFORM t.eq((SELECT count(*) FROM fn_recommend_slots(who,dev,90)), 0::bigint, '证书在使用中途到期');
END $$;

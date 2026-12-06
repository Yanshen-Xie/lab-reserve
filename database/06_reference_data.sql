-- =====================================================================
-- 06_reference_data.sql：系统运行必需的基础数据（参数、状态机、违规类型）
-- =====================================================================

INSERT INTO sys_param (param_key, param_value, description) VALUES
    ('max_active_reservations', '5',   '每人同时生效（待审批、待确认、已确认）的预约数上限'),
    ('max_waitlist_entries',    '3',   '每人同时进行中的候补数上限'),
    ('cancel_free_hours',       '2',   '开始前多少小时以内取消算临近取消'),
    ('checkin_early_min',       '15',  '最早可提前多少分钟签到'),
    ('noshow_grace_min',        '15',  '开始后多少分钟仍未签到判为爽约'),
    ('overtime_grace_min',      '10',  '超过结束时间多少分钟签退算超时'),
    ('autocheckout_min',        '60',  '结束后多少分钟仍未签退由系统自动签退'),
    ('offer_window_min',        '30',  '候补名额的确认时限（分钟）'),
    ('violation_window_days',   '90',  '违规分累计的统计窗口（天）'),
    ('suspend_threshold',       '6',   '窗口内违规分达到多少暂停预约资格'),
    ('suspend_days',            '14',  '暂停预约资格的天数'),
    ('appeal_days',             '7',   '违规记录可申诉的天数'),
    ('cert_pass_score',         '60',  '资质考核及格分'),
    ('remind_before_min',       '60',  '预约开始前多少分钟发送提醒'),
    ('cert_remind_days',        '30',  '操作证到期前多少天发送提醒');

INSERT INTO res_status_transition (from_status, to_status, description) VALUES
    ('pending',  'approved',  '审批通过'),
    ('pending',  'rejected',  '审批驳回'),
    ('pending',  'cancelled', '用户取消'),
    ('pending',  'revoked',   '管理员撤销'),
    ('pending',  'expired',   '超时未审批'),
    ('offered',  'pending',   '确认候补名额，等待审批'),
    ('offered',  'approved',  '确认候补名额'),
    ('offered',  'cancelled', '放弃候补名额'),
    ('offered',  'expired',   '候补名额超时未确认'),
    ('offered',  'revoked',   '管理员撤销'),
    ('approved', 'in_use',    '签到，开始使用'),
    ('approved', 'cancelled', '用户取消'),
    ('approved', 'revoked',   '管理员撤销'),
    ('approved', 'no_show',   '未按时签到，判为爽约'),
    ('in_use',   'completed', '签退，使用结束');

INSERT INTO device_status_transition (from_status, to_status) VALUES
    ('available',   'maintenance'),
    ('available',   'fault'),
    ('available',   'retired'),
    ('maintenance', 'available'),
    ('maintenance', 'fault'),
    ('maintenance', 'retired'),
    ('fault',       'maintenance'),
    ('fault',       'available'),
    ('fault',       'retired');

INSERT INTO violation_type (code, name, default_points, description) VALUES
    ('NO_SHOW',     '爽约',     3, '预约后未在签到时限内签到'),
    ('LATE_CANCEL', '临近取消', 1, '开始前 2 小时内取消已确认的预约'),
    ('OVERTIME',    '超时使用', 2, '超过预约结束时间仍未签退'),
    ('DAMAGE',      '损坏设备', 6, '违规操作导致设备损坏或故障'),
    ('RULE',        '违反操作规程', 3, '未按操作规程使用设备、未清理台面等');

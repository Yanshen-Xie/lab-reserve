-- =====================================================================
-- 10_comments.sql：表和列的注释。docs/数据字典.md 由 scripts/gen_dict.sh 从这些注释生成。
-- =====================================================================

COMMENT ON TABLE sys_param IS '系统参数：业务规则中的可调阈值，存储过程执行时读取';
COMMENT ON COLUMN sys_param.param_key IS '参数名';
COMMENT ON COLUMN sys_param.param_value IS '参数值';
COMMENT ON COLUMN sys_param.description IS '参数说明';

COMMENT ON TABLE department IS '院系';
COMMENT ON COLUMN department.dept_id IS '院系编号';
COMMENT ON COLUMN department.code IS '院系代码';
COMMENT ON COLUMN department.name IS '院系名称';

COMMENT ON TABLE app_user IS '用户：学生、教师、设备管理员、系统管理员';
COMMENT ON COLUMN app_user.user_id IS '用户编号';
COMMENT ON COLUMN app_user.account IS '学号或工号（登录名）';
COMMENT ON COLUMN app_user.name IS '姓名';
COMMENT ON COLUMN app_user.role IS '角色：student / teacher / lab_admin / sys_admin';
COMMENT ON COLUMN app_user.dept_id IS '所属院系';
COMMENT ON COLUMN app_user.email IS '电子邮箱';
COMMENT ON COLUMN app_user.phone IS '联系电话';
COMMENT ON COLUMN app_user.password_hash IS '口令的 bcrypt 哈希（pgcrypto crypt）';
COMMENT ON COLUMN app_user.is_active IS '账号是否有效，停用后立即不能登录';
COMMENT ON COLUMN app_user.created_at IS '创建时间';

COMMENT ON TABLE lab IS '实验室：设备的放置地点，由一名设备管理员负责';
COMMENT ON COLUMN lab.lab_id IS '实验室编号';
COMMENT ON COLUMN lab.name IS '实验室名称';
COMMENT ON COLUMN lab.building IS '所在楼宇';
COMMENT ON COLUMN lab.room IS '房间号';
COMMENT ON COLUMN lab.dept_id IS '所属院系';
COMMENT ON COLUMN lab.manager_id IS '负责人（设备管理员）';

COMMENT ON TABLE device_category IS '设备分类';
COMMENT ON COLUMN device_category.category_id IS '分类编号';
COMMENT ON COLUMN device_category.name IS '分类名称';
COMMENT ON COLUMN device_category.description IS '分类说明';

COMMENT ON TABLE device IS '设备：可预约的精密仪器及其预约规则';
COMMENT ON COLUMN device.device_id IS '设备编号';
COMMENT ON COLUMN device.asset_no IS '固定资产编号';
COMMENT ON COLUMN device.name IS '设备名称';
COMMENT ON COLUMN device.model IS '型号';
COMMENT ON COLUMN device.manufacturer IS '厂商';
COMMENT ON COLUMN device.category_id IS '设备分类';
COMMENT ON COLUMN device.lab_id IS '所在实验室';
COMMENT ON COLUMN device.status IS '设备状态：available / maintenance / fault / retired，只能经 sp_set_device_status 修改';
COMMENT ON COLUMN device.needs_approval IS '预约是否需要管理员审批';
COMMENT ON COLUMN device.slot_step_min IS '时间粒度（分钟），预约起止时间按此对齐';
COMMENT ON COLUMN device.min_slot_min IS '单次预约最短时长（分钟）';
COMMENT ON COLUMN device.max_slot_min IS '单次预约最长时长（分钟）';
COMMENT ON COLUMN device.max_advance_days IS '最多可提前预约的天数';
COMMENT ON COLUMN device.purchase_value IS '原值（元）';
COMMENT ON COLUMN device.purchase_date IS '购置日期';
COMMENT ON COLUMN device.description IS '简介';
COMMENT ON COLUMN device.created_at IS '入库时间';

COMMENT ON TABLE device_param IS '设备技术参数（多值属性，弱实体）';
COMMENT ON COLUMN device_param.device_id IS '设备';
COMMENT ON COLUMN device_param.param_name IS '参数名';
COMMENT ON COLUMN device_param.param_value IS '参数值';
COMMENT ON COLUMN device_param.unit IS '单位';
COMMENT ON COLUMN device_param.sort_order IS '显示顺序';

COMMENT ON TABLE device_open_hours IS '设备每周开放时段（弱实体，每天一个连续时段）';
COMMENT ON COLUMN device_open_hours.device_id IS '设备';
COMMENT ON COLUMN device_open_hours.weekday IS 'ISO 星期：1=周一 … 7=周日';
COMMENT ON COLUMN device_open_hours.open_time IS '开门时间';
COMMENT ON COLUMN device_open_hours.close_time IS '关门时间（可以是 24:00）';

COMMENT ON TABLE device_status_transition IS '设备状态允许的流转（触发器据此校验）';
COMMENT ON COLUMN device_status_transition.from_status IS '原状态';
COMMENT ON COLUMN device_status_transition.to_status IS '新状态';

COMMENT ON TABLE device_status_log IS '设备状态变更日志（触发器写入）';
COMMENT ON COLUMN device_status_log.log_id IS '日志编号';
COMMENT ON COLUMN device_status_log.device_id IS '设备';
COMMENT ON COLUMN device_status_log.from_status IS '原状态，入库时为空';
COMMENT ON COLUMN device_status_log.to_status IS '新状态';
COMMENT ON COLUMN device_status_log.changed_by IS '操作人，空表示系统';
COMMENT ON COLUMN device_status_log.changed_at IS '变更时间';
COMMENT ON COLUMN device_status_log.reason IS '变更原因';

COMMENT ON TABLE device_downtime IS '计划停机（维护保养）时段，同一设备不重叠';
COMMENT ON COLUMN device_downtime.downtime_id IS '停机记录编号';
COMMENT ON COLUMN device_downtime.device_id IS '设备';
COMMENT ON COLUMN device_downtime.period IS '停机时段 [开始, 结束)';
COMMENT ON COLUMN device_downtime.reason IS '停机原因';
COMMENT ON COLUMN device_downtime.created_by IS '安排人';
COMMENT ON COLUMN device_downtime.created_at IS '安排时间';

COMMENT ON TABLE cert_type IS '操作证类型（分级）';
COMMENT ON COLUMN cert_type.cert_type_id IS '证书类型编号';
COMMENT ON COLUMN cert_type.code IS '证书代码';
COMMENT ON COLUMN cert_type.name IS '证书名称';
COMMENT ON COLUMN cert_type.description IS '说明';
COMMENT ON COLUMN cert_type.max_level IS '最高等级';
COMMENT ON COLUMN cert_type.validity_months IS '有效期（月）';

COMMENT ON TABLE device_requirement IS '设备对操作证的要求（设备与证书类型的多对多联系）';
COMMENT ON COLUMN device_requirement.device_id IS '设备';
COMMENT ON COLUMN device_requirement.cert_type_id IS '证书类型';
COMMENT ON COLUMN device_requirement.min_level IS '要求的最低等级';

COMMENT ON TABLE user_cert IS '用户持有的操作证（用户与证书类型的多对多联系，每类只保留当前一条）';
COMMENT ON COLUMN user_cert.user_id IS '持证人';
COMMENT ON COLUMN user_cert.cert_type_id IS '证书类型';
COMMENT ON COLUMN user_cert.level IS '持有等级';
COMMENT ON COLUMN user_cert.issued_at IS '签发时间';
COMMENT ON COLUMN user_cert.expires_at IS '到期时间';
COMMENT ON COLUMN user_cert.status IS '状态：valid / revoked';
COMMENT ON COLUMN user_cert.reminded_at IS '已发送到期提醒的时间';

COMMENT ON TABLE cert_application IS '资质申请与审核记录';
COMMENT ON COLUMN cert_application.app_id IS '申请编号';
COMMENT ON COLUMN cert_application.user_id IS '申请人';
COMMENT ON COLUMN cert_application.cert_type_id IS '申请的证书类型';
COMMENT ON COLUMN cert_application.target_level IS '申请等级';
COMMENT ON COLUMN cert_application.training_hours IS '培训学时';
COMMENT ON COLUMN cert_application.exam_score IS '上机考核成绩';
COMMENT ON COLUMN cert_application.statement IS '培训与操作经历说明';
COMMENT ON COLUMN cert_application.status IS '状态：pending / approved / rejected / withdrawn';
COMMENT ON COLUMN cert_application.reviewer_id IS '审核人';
COMMENT ON COLUMN cert_application.review_comment IS '审核意见';
COMMENT ON COLUMN cert_application.created_at IS '提交时间';
COMMENT ON COLUMN cert_application.reviewed_at IS '审核时间';

COMMENT ON TABLE waitlist_entry IS '候补队列：时段已被占用时排队，释放后按先后顺延';
COMMENT ON COLUMN waitlist_entry.wait_id IS '候补编号';
COMMENT ON COLUMN waitlist_entry.device_id IS '设备';
COMMENT ON COLUMN waitlist_entry.user_id IS '候补人';
COMMENT ON COLUMN waitlist_entry.period IS '期望时段 [开始, 结束)';
COMMENT ON COLUMN waitlist_entry.purpose IS '实验用途';
COMMENT ON COLUMN waitlist_entry.status IS '状态：waiting / offered / accepted / declined / expired / cancelled';
COMMENT ON COLUMN waitlist_entry.created_at IS '加入时间（排队先后的依据）';
COMMENT ON COLUMN waitlist_entry.closed_at IS '结束时间';

COMMENT ON TABLE reservation IS '预约：核心业务表，占用态的时段由排他约束保证不重叠';
COMMENT ON COLUMN reservation.res_id IS '预约编号';
COMMENT ON COLUMN reservation.device_id IS '设备';
COMMENT ON COLUMN reservation.user_id IS '预约人';
COMMENT ON COLUMN reservation.period IS '预约时段 [开始, 结束)';
COMMENT ON COLUMN reservation.purpose IS '实验用途';
COMMENT ON COLUMN reservation.status IS '状态，允许的流转见 res_status_transition';
COMMENT ON COLUMN reservation.wait_id IS '由候补顺延生成时对应的候补记录';
COMMENT ON COLUMN reservation.offer_expires_at IS '候补名额的确认截止时间';
COMMENT ON COLUMN reservation.reviewer_id IS '审批人';
COMMENT ON COLUMN reservation.review_comment IS '审批意见';
COMMENT ON COLUMN reservation.reviewed_at IS '审批时间';
COMMENT ON COLUMN reservation.cancel_reason IS '取消、撤销、失效的原因';
COMMENT ON COLUMN reservation.check_in_at IS '签到时间';
COMMENT ON COLUMN reservation.check_out_at IS '签退时间';
COMMENT ON COLUMN reservation.reminded_at IS '已发送开始前提醒的时间';
COMMENT ON COLUMN reservation.created_at IS '提交时间';
COMMENT ON COLUMN reservation.updated_at IS '最后修改时间（触发器维护）';

COMMENT ON TABLE res_status_transition IS '预约状态允许的流转（触发器据此校验）';
COMMENT ON COLUMN res_status_transition.from_status IS '原状态';
COMMENT ON COLUMN res_status_transition.to_status IS '新状态';
COMMENT ON COLUMN res_status_transition.description IS '流转说明，写入状态日志';

COMMENT ON TABLE reservation_log IS '预约状态流转日志（触发器写入）';
COMMENT ON COLUMN reservation_log.log_id IS '日志编号';
COMMENT ON COLUMN reservation_log.res_id IS '预约';
COMMENT ON COLUMN reservation_log.from_status IS '原状态，创建时为空';
COMMENT ON COLUMN reservation_log.to_status IS '新状态';
COMMENT ON COLUMN reservation_log.changed_by IS '操作人，空表示系统自动处理';
COMMENT ON COLUMN reservation_log.changed_at IS '变更时间';
COMMENT ON COLUMN reservation_log.note IS '说明';

COMMENT ON TABLE violation_type IS '违规类型及默认扣分';
COMMENT ON COLUMN violation_type.code IS '类型代码';
COMMENT ON COLUMN violation_type.name IS '类型名称';
COMMENT ON COLUMN violation_type.default_points IS '默认扣分';
COMMENT ON COLUMN violation_type.description IS '说明';

COMMENT ON TABLE violation IS '违规记录与申诉';
COMMENT ON COLUMN violation.vio_id IS '违规编号';
COMMENT ON COLUMN violation.user_id IS '违规人';
COMMENT ON COLUMN violation.res_id IS '关联的预约（可空）';
COMMENT ON COLUMN violation.vio_type IS '违规类型';
COMMENT ON COLUMN violation.points IS '扣分（可与类型默认分不同，由记录人确定）';
COMMENT ON COLUMN violation.description IS '违规说明';
COMMENT ON COLUMN violation.status IS '状态：valid / appealing / revoked';
COMMENT ON COLUMN violation.recorded_by IS '记录人，空表示系统自动记录';
COMMENT ON COLUMN violation.created_at IS '记录时间';
COMMENT ON COLUMN violation.appeal_reason IS '申诉理由';
COMMENT ON COLUMN violation.appealed_at IS '申诉时间';
COMMENT ON COLUMN violation.handled_by IS '申诉处理人';
COMMENT ON COLUMN violation.handled_at IS '申诉处理时间';
COMMENT ON COLUMN violation.handle_comment IS '处理意见';

COMMENT ON TABLE user_suspension IS '预约资格暂停记录（违规分达到暂停线时由触发器生成）';
COMMENT ON COLUMN user_suspension.susp_id IS '暂停编号';
COMMENT ON COLUMN user_suspension.user_id IS '被暂停的用户';
COMMENT ON COLUMN user_suspension.period IS '暂停期 [开始, 结束)';
COMMENT ON COLUMN user_suspension.reason IS '原因';
COMMENT ON COLUMN user_suspension.trigger_vio_id IS '触发暂停的那条违规';
COMMENT ON COLUMN user_suspension.created_at IS '生成时间';
COMMENT ON COLUMN user_suspension.lifted_by IS '解除人';
COMMENT ON COLUMN user_suspension.lifted_at IS '解除时间';

COMMENT ON TABLE notification IS '站内通知';
COMMENT ON COLUMN notification.notif_id IS '通知编号';
COMMENT ON COLUMN notification.user_id IS '接收人';
COMMENT ON COLUMN notification.kind IS '类别：offer / review / revoked / violation / suspension / cert / waitlist / remind';
COMMENT ON COLUMN notification.title IS '标题';
COMMENT ON COLUMN notification.content IS '内容';
COMMENT ON COLUMN notification.res_id IS '相关预约';
COMMENT ON COLUMN notification.is_read IS '是否已读';
COMMENT ON COLUMN notification.created_at IS '发送时间';

COMMENT ON VIEW v_device_overview IS '设备总览：设备、分类、实验室、负责人、资质要求、今日占用';
COMMENT ON VIEW v_reservation_detail IS '预约明细：连接设备、实验室、预约人、审批人';
COMMENT ON VIEW v_user_credit IS '用户信用：近期违规分、是否处于暂停期';
COMMENT ON VIEW v_user_cert IS '用户持证情况（含是否在有效期内）';
COMMENT ON MATERIALIZED VIEW mv_device_daily_usage IS '按设备、按天汇总的使用统计（物化视图，定时刷新）';
COMMENT ON VIEW v_device_utilization_30d IS '近 30 天设备利用率';
COMMENT ON VIEW v_usage_heatmap IS '近 90 天各星期、各小时的占用机时';

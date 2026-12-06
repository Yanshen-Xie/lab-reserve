-- =====================================================================
-- 05_indexes.sql：索引（每一条对应一个具体查询，效果见 docs/test-results/performance.md）
-- 主键、唯一约束、排他约束自带的索引不在这里重复：
--   reservation_no_overlap 自带 GiST(device_id, period) 部分索引，服务冲突检测（只看占用态的预约）。
-- =====================================================================

-- 外键列：按实验室、分类筛选设备；按预约查日志
CREATE INDEX idx_device_lab       ON device (lab_id);
CREATE INDEX idx_device_category  ON device (category_id);
CREATE INDEX idx_reslog_res       ON reservation_log (res_id, changed_at);
CREATE INDEX idx_devlog_device    ON device_status_log (device_id, changed_at);

-- 设备名称、型号模糊检索（ILIKE '%关键字%' 用不了 B 树，用三元组 GIN 索引）
CREATE INDEX idx_device_name_trgm  ON device USING gin (name gin_trgm_ops);
CREATE INDEX idx_device_model_trgm ON device USING gin (model gin_trgm_ops);

-- 排期表与统计要连同"已完成"的预约一起按设备和时段查询。排他约束自带的索引是部分索引
-- （只含占用态），这类查询用不上，所以另建一个覆盖全部状态的 GiST 索引（见 perf 对比 Q1）
CREATE INDEX idx_res_device_period ON reservation USING gist (device_id, period);

-- "我的预约"：按用户、按开始时间倒序分页
CREATE INDEX idx_res_user_start ON reservation (user_id, lower(period) DESC);

-- 审批队列：只索引待审批的少量行（部分索引）
CREATE INDEX idx_res_pending ON reservation (device_id, lower(period)) WHERE status = 'pending';

-- 定时任务扫描：爽约判定扫已确认的预约，候补超时扫待确认的，自动签退扫使用中的
CREATE INDEX idx_res_approved_start ON reservation (lower(period)) WHERE status = 'approved';
CREATE INDEX idx_res_offer_expire   ON reservation (offer_expires_at) WHERE status = 'offered';
CREATE INDEX idx_res_inuse_end      ON reservation (upper(period)) WHERE status = 'in_use';

-- 候补顺延：按设备和时段找排队中的候补
CREATE INDEX idx_wait_device_period ON waitlist_entry USING gist (device_id, period) WHERE status = 'waiting';
CREATE INDEX idx_wait_user          ON waitlist_entry (user_id, created_at DESC);

-- 资质申请审核队列
CREATE INDEX idx_certapp_pending ON cert_application (created_at) WHERE status = 'pending';
CREATE UNIQUE INDEX uq_certapp_one_pending ON cert_application (user_id, cert_type_id) WHERE status = 'pending';
CREATE INDEX idx_certapp_user ON cert_application (user_id, created_at DESC);

-- 违规：按用户统计近期违规分
CREATE INDEX idx_violation_user_time ON violation (user_id, created_at) WHERE status <> 'revoked';
CREATE INDEX idx_violation_appealing ON violation (appealed_at) WHERE status = 'appealing';

-- 通知：未读通知
CREATE INDEX idx_notif_user ON notification (user_id, created_at DESC);
CREATE INDEX idx_notif_unread ON notification (user_id) WHERE NOT is_read;

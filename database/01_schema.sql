-- =====================================================================
-- 高校实验室精密设备预约系统  建表脚本
-- 01_schema.sql：扩展、枚举类型、基本表与完整性约束
-- 目标数据库：PostgreSQL 16
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;   -- 排他约束里把整数列和时间区间放进同一个 GiST 索引
CREATE EXTENSION IF NOT EXISTS pg_trgm;      -- 设备名称模糊检索
CREATE EXTENSION IF NOT EXISTS pgcrypto;     -- 口令哈希 crypt()/gen_salt()

-- ---------------------------------------------------------------------
-- 枚举类型
-- ---------------------------------------------------------------------
CREATE TYPE user_role     AS ENUM ('student', 'teacher', 'lab_admin', 'sys_admin');
CREATE TYPE device_status AS ENUM ('available', 'maintenance', 'fault', 'retired');
-- 预约状态：pending 待审批 / offered 候补待确认 / approved 已确认 / in_use 使用中 /
-- completed 已完成 / cancelled 已取消 / rejected 已驳回 / no_show 爽约 /
-- expired 已失效（未审批或候补超时）/ revoked 被撤销（设备故障、维护、用户被暂停）
CREATE TYPE res_status    AS ENUM ('pending', 'offered', 'approved', 'in_use', 'completed',
                                   'cancelled', 'rejected', 'no_show', 'expired', 'revoked');
CREATE TYPE wait_status   AS ENUM ('waiting', 'offered', 'accepted', 'declined', 'expired', 'cancelled');
CREATE TYPE app_status    AS ENUM ('pending', 'approved', 'rejected', 'withdrawn');
CREATE TYPE cert_status   AS ENUM ('valid', 'revoked');
CREATE TYPE vio_status    AS ENUM ('valid', 'appealing', 'revoked');

-- ---------------------------------------------------------------------
-- 系统参数（业务规则里的可调阈值）
-- ---------------------------------------------------------------------
CREATE TABLE sys_param (
    param_key   varchar(40)  PRIMARY KEY,
    param_value varchar(64)  NOT NULL,
    description varchar(200) NOT NULL
);

-- ---------------------------------------------------------------------
-- 组织与用户
-- ---------------------------------------------------------------------
CREATE TABLE department (
    dept_id serial      PRIMARY KEY,
    code    varchar(16) NOT NULL UNIQUE,
    name    varchar(64) NOT NULL UNIQUE
);

CREATE TABLE app_user (
    user_id       serial       PRIMARY KEY,
    account       varchar(20)  NOT NULL UNIQUE CHECK (account ~ '^[A-Za-z0-9_]{3,20}$'),
    name          varchar(32)  NOT NULL CHECK (length(btrim(name)) > 0),
    role          user_role    NOT NULL,
    dept_id       int          NOT NULL REFERENCES department (dept_id),
    email         varchar(64)  UNIQUE CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    phone         varchar(20)  CHECK (phone ~ '^[0-9+\-]{6,20}$'),
    password_hash text         NOT NULL,
    is_active     boolean      NOT NULL DEFAULT true,
    created_at    timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE lab (
    lab_id     serial      PRIMARY KEY,
    name       varchar(64) NOT NULL UNIQUE,
    building   varchar(32) NOT NULL,
    room       varchar(16) NOT NULL,
    dept_id    int         NOT NULL REFERENCES department (dept_id),
    manager_id int         NOT NULL REFERENCES app_user (user_id),   -- 负责该实验室的设备管理员
    UNIQUE (building, room)
);

-- ---------------------------------------------------------------------
-- 设备信息库
-- ---------------------------------------------------------------------
CREATE TABLE device_category (
    category_id serial       PRIMARY KEY,
    name        varchar(32)  NOT NULL UNIQUE,
    description varchar(200)
);

CREATE TABLE device (
    device_id        serial        PRIMARY KEY,
    asset_no         varchar(20)   NOT NULL UNIQUE,                 -- 固定资产编号
    name             varchar(64)   NOT NULL,
    model            varchar(64)   NOT NULL,
    manufacturer     varchar(64)   NOT NULL,
    category_id      int           NOT NULL REFERENCES device_category (category_id),
    lab_id           int           NOT NULL REFERENCES lab (lab_id),
    status           device_status NOT NULL DEFAULT 'available',
    needs_approval   boolean       NOT NULL DEFAULT false,          -- 预约是否需要管理员审批
    slot_step_min    smallint      NOT NULL DEFAULT 30 CHECK (slot_step_min IN (15, 30, 60)),
    min_slot_min     smallint      NOT NULL DEFAULT 30,
    max_slot_min     smallint      NOT NULL DEFAULT 240,
    max_advance_days smallint      NOT NULL DEFAULT 14 CHECK (max_advance_days BETWEEN 1 AND 90),
    purchase_value   numeric(12,2) NOT NULL CHECK (purchase_value >= 0),
    purchase_date    date          NOT NULL,
    description      text,
    created_at       timestamptz   NOT NULL DEFAULT now(),
    CHECK (min_slot_min > 0 AND min_slot_min <= max_slot_min AND max_slot_min <= 720),
    CHECK (min_slot_min % slot_step_min = 0 AND max_slot_min % slot_step_min = 0)
);

-- 设备技术参数：多值属性单独成表（1NF）
CREATE TABLE device_param (
    device_id   int          NOT NULL REFERENCES device (device_id) ON DELETE CASCADE,
    param_name  varchar(32)  NOT NULL,
    param_value varchar(128) NOT NULL,
    unit        varchar(16),
    sort_order  smallint     NOT NULL DEFAULT 0,
    PRIMARY KEY (device_id, param_name)
);

-- 每周开放时段（ISO 星期：1=周一 … 7=周日；一天一个连续时段）
CREATE TABLE device_open_hours (
    device_id  int      NOT NULL REFERENCES device (device_id) ON DELETE CASCADE,
    weekday    smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    open_time  time     NOT NULL,
    close_time time     NOT NULL,
    PRIMARY KEY (device_id, weekday),
    CHECK (open_time < close_time)
);

-- 设备状态允许的流转（数据驱动的状态机，由触发器检查）
CREATE TABLE device_status_transition (
    from_status device_status NOT NULL,
    to_status   device_status NOT NULL,
    PRIMARY KEY (from_status, to_status),
    CHECK (from_status <> to_status)
);

CREATE TABLE device_status_log (
    log_id      bigserial     PRIMARY KEY,
    device_id   int           NOT NULL REFERENCES device (device_id) ON DELETE CASCADE,
    from_status device_status,
    to_status   device_status NOT NULL,
    changed_by  int           REFERENCES app_user (user_id),
    changed_at  timestamptz   NOT NULL,
    reason      varchar(200)
);

-- 计划停机（维护保养）时段：同一设备的停机时段不能重叠
CREATE TABLE device_downtime (
    downtime_id serial       PRIMARY KEY,
    device_id   int          NOT NULL REFERENCES device (device_id) ON DELETE CASCADE,
    period      tstzrange    NOT NULL,
    reason      varchar(200) NOT NULL,
    created_by  int          NOT NULL REFERENCES app_user (user_id),
    created_at  timestamptz  NOT NULL DEFAULT now(),
    CHECK (NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)),
    EXCLUDE USING gist (device_id WITH =, period WITH &&)
);

-- ---------------------------------------------------------------------
-- 操作资质
-- ---------------------------------------------------------------------
CREATE TABLE cert_type (
    cert_type_id    serial       PRIMARY KEY,
    code            varchar(16)  NOT NULL UNIQUE,
    name            varchar(32)  NOT NULL UNIQUE,
    description     varchar(200),
    max_level       smallint     NOT NULL DEFAULT 3 CHECK (max_level BETWEEN 1 AND 5),
    validity_months smallint     NOT NULL DEFAULT 24 CHECK (validity_months > 0)
);

-- 设备对操作证的要求：某设备要求持有某类证且等级不低于 min_level
CREATE TABLE device_requirement (
    device_id    int      NOT NULL REFERENCES device (device_id) ON DELETE CASCADE,
    cert_type_id int      NOT NULL REFERENCES cert_type (cert_type_id),
    min_level    smallint NOT NULL CHECK (min_level >= 1),
    PRIMARY KEY (device_id, cert_type_id)
);

-- 用户当前持有的操作证（每类证只保留当前一条，升级时更新等级）
CREATE TABLE user_cert (
    user_id      int         NOT NULL REFERENCES app_user (user_id),
    cert_type_id int         NOT NULL REFERENCES cert_type (cert_type_id),
    level        smallint    NOT NULL CHECK (level >= 1),
    issued_at    timestamptz NOT NULL,
    expires_at   timestamptz NOT NULL,
    status       cert_status NOT NULL DEFAULT 'valid',
    reminded_at  timestamptz,                               -- 已发送到期提醒的时间
    PRIMARY KEY (user_id, cert_type_id),
    CHECK (expires_at > issued_at)
);

-- 资质申请与审核
CREATE TABLE cert_application (
    app_id         serial       PRIMARY KEY,
    user_id        int          NOT NULL REFERENCES app_user (user_id),
    cert_type_id   int          NOT NULL REFERENCES cert_type (cert_type_id),
    target_level   smallint     NOT NULL CHECK (target_level >= 1),
    training_hours numeric(5,1) NOT NULL CHECK (training_hours >= 0),
    exam_score     numeric(5,1) NOT NULL CHECK (exam_score BETWEEN 0 AND 100),
    statement      varchar(500) NOT NULL,
    status         app_status   NOT NULL DEFAULT 'pending',
    reviewer_id    int          REFERENCES app_user (user_id),
    review_comment varchar(200),
    created_at     timestamptz  NOT NULL DEFAULT now(),
    reviewed_at    timestamptz,
    -- 审核过的申请必须有审核人和审核时间，未审核的不能有
    CHECK ((status IN ('approved', 'rejected')) = (reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL)),
    CHECK (reviewer_id IS NULL OR reviewer_id <> user_id)
);

-- ---------------------------------------------------------------------
-- 预约与候补
-- ---------------------------------------------------------------------
CREATE TABLE waitlist_entry (
    wait_id    bigserial    PRIMARY KEY,
    device_id  int          NOT NULL REFERENCES device (device_id),
    user_id    int          NOT NULL REFERENCES app_user (user_id),
    period     tstzrange    NOT NULL,
    purpose    varchar(200) NOT NULL,
    status     wait_status  NOT NULL DEFAULT 'waiting',
    created_at timestamptz  NOT NULL,
    closed_at  timestamptz,
    CHECK (NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)),
    CHECK ((status IN ('waiting', 'offered')) = (closed_at IS NULL)),
    -- 同一用户对同一设备不能有两条时段重叠的进行中候补
    EXCLUDE USING gist (user_id WITH =, device_id WITH =, period WITH &&)
        WHERE (status IN ('waiting', 'offered'))
);

CREATE TABLE reservation (
    res_id           bigserial    PRIMARY KEY,
    device_id        int          NOT NULL REFERENCES device (device_id),
    user_id          int          NOT NULL REFERENCES app_user (user_id),
    period           tstzrange    NOT NULL,                        -- 预约时段 [开始, 结束)
    purpose          varchar(200) NOT NULL CHECK (length(btrim(purpose)) > 0),
    status           res_status   NOT NULL,
    wait_id          bigint       UNIQUE REFERENCES waitlist_entry (wait_id),  -- 由候补转来时指向候补记录
    offer_expires_at timestamptz,                                   -- 候补名额的确认截止时间
    reviewer_id      int          REFERENCES app_user (user_id),
    review_comment   varchar(200),
    reviewed_at      timestamptz,
    cancel_reason    varchar(200),
    check_in_at      timestamptz,
    check_out_at     timestamptz,
    reminded_at      timestamptz,                                   -- 已发送开始前提醒的时间
    created_at       timestamptz  NOT NULL,
    updated_at       timestamptz  NOT NULL,
    CHECK (NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)
           AND lower_inc(period) AND NOT upper_inc(period)),
    CHECK (status <> 'offered' OR (wait_id IS NOT NULL AND offer_expires_at IS NOT NULL)),
    CHECK (status NOT IN ('in_use', 'completed') OR check_in_at IS NOT NULL),
    CHECK (status <> 'completed' OR check_out_at IS NOT NULL),
    CHECK (check_out_at IS NULL OR check_out_at >= check_in_at),
    CHECK ((reviewer_id IS NULL) = (reviewed_at IS NULL)),
    -- 核心约束：同一设备上处于占用态的预约，时段两两不重叠。
    -- 这条排他约束在数据库层面保证并发下单时绝不会重复占用同一时段。
    CONSTRAINT reservation_no_overlap EXCLUDE USING gist (device_id WITH =, period WITH &&)
        WHERE (status IN ('pending', 'offered', 'approved', 'in_use'))
);

-- 计划区间首尾相接仍可能提前签到，实际使用状态另行保证每台设备至多一人。
CREATE UNIQUE INDEX uq_reservation_device_in_use ON reservation (device_id) WHERE status = 'in_use';
CREATE UNIQUE INDEX uq_reservation_id_user ON reservation (res_id, user_id);

-- 预约状态允许的流转
CREATE TABLE res_status_transition (
    from_status res_status   NOT NULL,
    to_status   res_status   NOT NULL,
    description varchar(64)  NOT NULL,
    PRIMARY KEY (from_status, to_status),
    CHECK (from_status <> to_status)
);

-- 预约状态流转历史（由触发器写入）
CREATE TABLE reservation_log (
    log_id      bigserial   PRIMARY KEY,
    res_id      bigint      NOT NULL REFERENCES reservation (res_id) ON DELETE CASCADE,
    from_status res_status,
    to_status   res_status  NOT NULL,
    changed_by  int         REFERENCES app_user (user_id),          -- 空表示系统自动处理
    changed_at  timestamptz NOT NULL,
    note        varchar(200)
);

-- ---------------------------------------------------------------------
-- 违规与信用
-- ---------------------------------------------------------------------
CREATE TABLE violation_type (
    code           varchar(16)  PRIMARY KEY,
    name           varchar(32)  NOT NULL UNIQUE,
    default_points smallint     NOT NULL CHECK (default_points BETWEEN 1 AND 20),
    description    varchar(200) NOT NULL
);

CREATE TABLE violation (
    vio_id         bigserial    PRIMARY KEY,
    user_id        int          NOT NULL REFERENCES app_user (user_id),
    res_id         bigint,
    vio_type       varchar(16)  NOT NULL REFERENCES violation_type (code),
    points         smallint     NOT NULL CHECK (points BETWEEN 1 AND 20),
    description    varchar(200) NOT NULL,
    status         vio_status   NOT NULL DEFAULT 'valid',
    recorded_by    int          REFERENCES app_user (user_id),      -- 空表示系统自动记录
    created_at     timestamptz  NOT NULL,
    appeal_reason  varchar(300),
    appealed_at    timestamptz,
    handled_by     int          REFERENCES app_user (user_id),
    handled_at     timestamptz,
    handle_comment varchar(200),
    CHECK ((appeal_reason IS NULL) = (appealed_at IS NULL)),
    CHECK (status <> 'appealing' OR appeal_reason IS NOT NULL),
    CHECK ((handled_by IS NULL) = (handled_at IS NULL)),
    CONSTRAINT violation_reservation_user_fkey FOREIGN KEY (res_id, user_id)
        REFERENCES reservation (res_id, user_id)
);
-- 同一次预约的同一类违规只记一次（定时任务重复执行、并发执行时保证幂等）
CREATE UNIQUE INDEX uq_violation_res_type ON violation (res_id, vio_type) WHERE res_id IS NOT NULL;

-- 暂停预约资格：同一用户生效中的暂停期不能重叠
CREATE TABLE user_suspension (
    susp_id        bigserial    PRIMARY KEY,
    user_id        int          NOT NULL REFERENCES app_user (user_id),
    period         tstzrange    NOT NULL,
    reason         varchar(200) NOT NULL,
    trigger_vio_id bigint       REFERENCES violation (vio_id),
    created_at     timestamptz  NOT NULL,
    lifted_by      int          REFERENCES app_user (user_id),
    lifted_at      timestamptz,
    CHECK (NOT isempty(period) AND NOT lower_inf(period) AND NOT upper_inf(period)),
    EXCLUDE USING gist (user_id WITH =, period WITH &&) WHERE (lifted_at IS NULL)
);

-- ---------------------------------------------------------------------
-- 站内通知
-- ---------------------------------------------------------------------
CREATE TABLE notification (
    notif_id   bigserial    PRIMARY KEY,
    user_id    int          NOT NULL REFERENCES app_user (user_id),
    kind       varchar(20)  NOT NULL,
    title      varchar(64)  NOT NULL,
    content    varchar(400) NOT NULL,
    res_id     bigint       REFERENCES reservation (res_id) ON DELETE SET NULL,
    is_read    boolean      NOT NULL DEFAULT false,
    created_at timestamptz  NOT NULL
);

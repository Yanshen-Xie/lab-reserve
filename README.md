# 精仪约 · 高校实验室精密设备预约系统

数据库系统实验课程设计（选题二）。设计思路、技术栈与调试记录见 [docs/项目总览与进展.md](docs/项目总览与进展.md)。系统管理高校昂贵实验设备的预约：设备信息库、按操作证等级的资质准入、时段冲突检测、预约状态流转、取消后的候补顺延、签到签退、违规记录与自动暂停、统计报表。

- 数据库：PostgreSQL 16（业务规则主要用存储函数、触发器和排他约束实现，存储过程负责刷新统计）
- 后端：Node.js 20 + Fastify + node-postgres，TypeScript
- 前端：React 18 + Ant Design 5 + ECharts，Vite 构建

[演示导航](docs/演示导航.md)按课程评分项目列出视频时间、设计图、SQL 脚本和测试记录。

## 界面

界面围绕仪器查找、资质准入、周排期与预约进度组织。工作台以深蓝、青绿渐变突出搜索和时段选择，仪器卡片按类别配色，状态同步保留文字标签。登录页和工作区右侧的粒子随指针散开，系统开启“减少动态效果”时显示静态背景。桌面提供分组导航，手机使用抽屉导航与独立时段选择表单。设备分类图形、状态标签、表格与弹窗沿用同一套视觉样式。

![科研工作台](docs/images/ui_dashboard_green.png)

![仪器设备库](docs/images/ui_devices_green.png)

![仪器档案与周排期](docs/images/ui_schedule_green.png)

设备详情中选择实验时长，可以查看近七天的推荐时段。系统优先减少下次实验无法利用的零碎机时，点击推荐即可填写用途。算法、对照实验与浏览器实测见[排期推荐验证](docs/test-results/排期推荐验证.md)。

校徽和矢量图形的来源见[图形说明](web/public/ASSETS.md)，12 月 8 日的浏览器检查见[界面验证](docs/test-results/界面改版验证.md)。

## 目录结构

```
database/
  00_roles.sql             数据库角色（超级用户执行一次）：创建受限的应用账号 labres_app
  01_schema.sql            建表：枚举、23 张表、主外码、CHECK、排他约束
  02_functions.sql         工具函数与 22 个业务例程（sp_*），含设备规则复核
  03_triggers.sql          13 个触发器：状态机校验、状态日志、自动暂停、撤销预约、跨表完整性
  04_views.sql             6 个视图 + 1 个物化视图
  05_indexes.sql           索引（每条注明对应的查询）
  06_reference_data.sql    系统参数、状态流转规则、违规类型
  07_seed_demo.sql         演示数据：院系、用户、实验室、16 台设备、操作证
  08_simulate_history.sql  用真实存储过程模拟最近 6 周的使用历史
  09_security.sql          最小权限授权：业务表只能经存储过程修改（SECURITY DEFINER、列级权限）
  10_comments.sql          表和列的注释（数据字典由此生成）
  11_slot_recommendations.sql  按资质和空档计算近期可约时段
  tests/                   数据库层测试（10 个文件，313 项断言）
  migrations/              保留现有数据的版本升级脚本
  perf/gen_bulk.sql        性能测试用的约 100 万条预约
server/
  src/                     后端源码（routes/ 下 10 个路由模块，67 个常规接口，另有测试时钟接口）
  test/                    接口及升级测试（vitest，63 个用例，含跨业务并发、隐私审计与数据保留）
  bench/concurrency.ts     并发一致性测试（6 个实验，含对照组）
  bench/perf.ts            索引与查询优化对比
  bench/http_load.ts       接口压测与经接口的并发抢订
web/src/                   前端源码（17 个页面）
docs/
  需求分析.md、数据库设计.md、接口文档.md、数据字典.md（自动生成）
  diagrams/                用例图、架构图、功能模块图、E-R 图、状态机、流程图、数据流图的源文件
  images/                  上述图片与界面截图
  test-results/            全部测试的详细输出、性能对比、压测结果、执行计划原文、优化记录
scripts/                   建库、测试、生成数据字典、启动脚本
```

## 部署

### 1. 准备环境

需要 PostgreSQL 16（含 contrib 扩展 btree_gist、pg_trgm、pgcrypto）和 Node.js 20。没有管理员权限时可以用 conda 在用户目录安装：

```bash
conda create -p ./env -c conda-forge postgresql=16 nodejs=20
export PATH=$PWD/env/bin:$PATH
```

解压后从 lab-reserve 目录运行命令。Linux 下若解压工具未保留执行权限，先运行 `chmod +x scripts/*.sh`。Windows 使用 Git Bash，将 PostgreSQL 的 bin 目录加入 PATH，并将数据库程序和数据目录放在纯英文路径。若当前目录含中文，请将下一步的 pgdata 及日志路径统一换成纯英文绝对路径。下方初始化命令用于新建本机演示实例，已有实例从创建项目账号开始。示例密码用于本机演示，部署时请设置独立密码并同步更新连接配置。

### 2. 创建数据库

```bash
# 若还没有数据库实例，先初始化一个（端口可自选）
initdb -D pgdata -U postgres -E UTF8 --no-locale -A scram-sha-256 -W
pg_ctl -D pgdata -o "-p 55432 -c timezone=Asia/Shanghai -c max_connections=160" -l pgdata/server.log start

# 用超级用户建项目账号和库（btree_gist 等扩展是受信任扩展，库的所有者即可创建）
psql -p 55432 -U postgres -c "CREATE ROLE labres LOGIN PASSWORD 'labres_dev_2026'"
psql -p 55432 -U postgres -c "CREATE DATABASE labreserve OWNER labres"
psql -p 55432 -U postgres -c "CREATE DATABASE labreserve_test OWNER labres"   # 测试用，可选
# 创建后端使用的受限应用账号（密码可自定，需与 server/.env 中 APP_PGPASSWORD 一致）
psql -p 55432 -U postgres -v app_password=labres_app_2026 -f database/00_roles.sql
```

### 3. 建表并导入演示数据

初始化脚本会重建目标库的 public 模式。请使用独立的空库，确认连接参数后执行。已有业务库请使用下文的升级步骤。

```bash
export PGCLIENTENCODING=UTF8
export PGHOST=127.0.0.1 PGPORT=55432 PGUSER=labres PGPASSWORD=labres_dev_2026 PGDATABASE=labreserve
scripts/init_db.sh --demo      # 结构 + 基础数据 + 演示数据 + 模拟 6 周历史（约 20 秒）
```

`--seed` 只导入演示用的基础数据，不模拟历史；不带参数只建结构和必需的基础数据。脚本会先清空 public 模式再重建；应用账号存在时自动执行 09_security.sql 授权。

### 4. 启动

```bash
cp server/.env.example server/.env    # 按实际修改数据库连接、端口；后端用 APP_PGUSER（labres_app）连库；JWT_SECRET 务必改成随机字符串
scripts/start.sh                       # 安装依赖、构建前后端，并在 .env 指定的端口启动
```

`.nvmrc`固定本次验证的Node.js 20.20.2。Windows下使用Git Bash执行`.sh`脚本，PostgreSQL16的程序和数据目录使用ASCII路径；项目源码目录可含中文。仓库的`.gitattributes`会保留脚本的LF换行。

浏览器打开 `http://127.0.0.1:3180`。开发时也可以分别运行 `cd server && npm run dev` 和 `cd web && npm run dev`（前端开发服务器把 /api 转发到 3180 端口）。

### 已有数据库升级

停止应用，使用库所有者的`PGUSER/PGPASSWORD`连接，保留备份后执行迁移。

```bash
pg_dump -Fc -f labreserve-before-upgrade.dump
# 已完成 12 月 8 日迁移的库可以跳过下一行
psql -X -v ON_ERROR_STOP=1 -f database/migrations/20261208_booking_consistency.sql
psql -X -v ON_ERROR_STOP=1 -f database/11_slot_recommendations.sql
```

迁移保留用户和预约记录，修复旧候补与申请状态，并复核将来的预约。若一台设备已有多条“使用中”记录，迁移会整体回滚并提示先核对实际使用者、完成签退。迁移后重新构建并启动应用。详细规则见[事务与一致性](docs/事务与一致性.md)。

### 演示账号（密码都是 123456）

| 角色 | 账号 | 说明 |
|---|---|---|
| 系统管理员 | admin | 用户、暂停记录、业务参数 |
| 设备管理员 | lab_chen | 负责电子显微镜室、材料表征实验室 |
| 设备管理员 | lab_wang | 负责光谱分析、色谱质谱实验室 |
| 设备管理员 | lab_li | 负责生命科学公共平台 |
| 教师 | T1001–T1004 | |
| 学生 | 24310101 等 20 个 | 24310101 张一鸣持有电镜 2 级、射线 1 级证；模拟历史会让几名爽约较多的学生进入暂停期（见“暂停记录”页） |

## 只读验收

按第 3 步导出连接变量后，可以直接核对[复测结果](docs/test-results/提交复测.md)。先在页面完成预约、取消、候补确认与签到签退，再执行下列命令。验收查询在同一只读快照内分七步核对数据。

- 第 1 至 3 步查看对象数量、最新预约、候补来源和状态日志。第 4 步统计重叠占用、同机多人使用、候补关联偏差、违规责任人偏差和预约当前状态与末条日志的差异。
- 第 5 步展示设备参数数量、证书等级要求、审批设置及申请和违规分布。空库初始化后，业务统计随实际操作产生。
- 第 6 步按日志编号逐条检查流转。每行的 `events` 是事件总数，后三列分别为断链、非法流转和预约初态异常数。第 7 步核对设备末态、候补交接、两类证书等级上限及暂停记录的责任人。第 4、6、7 步的异常计数均预期为 0。

```bash
psql -X -v ON_ERROR_STOP=1 -d labreserve -f docs/验收查询.sql
# 以管理员为单位，独立核对报表、导出设备范围和机时排序
psql -X -v ON_ERROR_STOP=1 -d labreserve -f docs/报表范围.sql
```

报告第 4、7、8 章的[专项实验脚本与复现步骤](scripts/report/README.md)分别覆盖逐格枚举、事务隔离与锁等待、六类参数化查询。

## 测试与复现

使用第 2 步的 labreserve_test 专用库。全套测试将 TEST_PGDATABASE 设为 labreserve_test。接口测试与应用共用 server/.env 的受限账号配置，外部同名环境变量优先。更换应用账号密码时，请同步更新 server/.env 并核对当前终端的连接变量。两个子项目均需完成 npm ci，运行启动脚本时会自动安装。请保留第 3 步的库所有者连接变量和后端 server/.env 配置。测试会重建测试库中的 public 模式并更新 docs/test-results 下的输出。百连接实验建议将 max_connections 设为 160 或更高。

```bash
# 一次跑完数据库层、接口、并发测试，详细输出写入 docs/test-results/；加 --perf 另外重建性能库并做索引对比和接口压测
scripts/test_all.sh

# 可选性能实验，首次使用时另建专用库
PGPASSWORD= psql -p 55432 -U postgres -d postgres -W -c "CREATE DATABASE labreserve_perf OWNER labres"
scripts/test_all.sh --perf
```

也可以分别运行：

```bash
# 数据库层测试：每个文件在事务中执行后回滚
PGDATABASE=labreserve_test scripts/init_db.sh --seed
PGDATABASE=labreserve_test scripts/test_db.sh            # 10 个文件，313 项断言

# 接口测试：每个测试文件开始时自动重建 labreserve_test
scripts/test_api.sh                                     # 6 个文件，63 个用例

# 并发一致性测试（结果写入 docs/test-results/concurrency.txt）
(cd server && TEST_PGDATABASE=labreserve_test npx tsx bench/concurrency.ts)

# 索引与查询优化对比（需要单独的库，结果写入 docs/test-results/performance.md）
PGDATABASE=labreserve_perf scripts/init_db.sh --seed
PGDATABASE=labreserve_perf psql -X -1 -v ON_ERROR_STOP=1 -f database/perf/gen_bulk.sql
(cd server && PGDATABASE=labreserve_perf npx tsx bench/perf.ts)
(cd server && PGDATABASE=labreserve_perf npx tsx bench/http_load.ts)

# 重新生成数据字典
scripts/gen_dict.sh
```

测试使用的时钟固定在"两周后的周一 08:00（北京时间）"，通过会话变量 `app.fake_now` 实现（见 `fn_now()`），所以结果不受运行日期影响。

并发脚本峰值使用109个控制与业务连接，测试实例需为这些连接及保留连接留出容量，以上启动示例使用160。脚本启动时检查连接数，业务不变量失败时返回非零退出码。新增加的跨业务场景见`database/tests/t09_consistency.sql`、`server/test/consistency.test.ts`；升级及回滚保护见`server/test/migration.test.ts`。

2026年12月8日在PostgreSQL 16.16、Node.js 20.20.2上的性能、升级与界面检查见[本次验证](docs/test-results/20261208验证.md)；2026年12月26日新增时段推荐与顺延日志隐私保护后，在实验室服务器上用 `scripts/test_all.sh` 复测全部测试（313 项数据库断言、63 个接口用例、6 组并发实验全部通过），输出见 `docs/test-results/`。12 月 27 日的独立复测及双账号回查见[提交复测](docs/test-results/提交复测.md)。

## 主要设计

- **冲突检测**：`reservation` 上的排他约束 `EXCLUDE USING gist (device_id WITH =, period WITH &&) WHERE (status IN 占用态)`，在数据库层面保证同一设备的有效预约时段不重叠，并发下单也不会重复占用。
- **状态流转**：允许的流转写在 `res_status_transition`、`device_status_transition` 两张表中，由触发器检查；每次流转由触发器写入状态日志。
- **实际交接**：预约区间可以首尾相接，`in_use`的部分唯一索引另行保证一台设备至多一名实际使用者；前人签退后下一位才能签到，签到时重查当前资质。
- **候补顺延**：时段被释放（取消、驳回、待审批失效、爽约、提前签退、名额超时）时，按排队先后把整段空闲且满足资质、配额的候补转为待确认预约。满额候补保留排队，定时任务在配额释放后重试；名额结束时触发器同步关闭候补记录；顺延日志对候补本人隐藏原操作人身份，保留设备管理方审计权限。
- **信用与暂停**：违规表上的触发器重新计算 90 天内的违规分，达到 6 分自动生成暂停记录；暂停记录上的触发器撤销暂停期内的预约。申诉成功使分数回落时自动解除。
- **最小权限**：后端使用的 labres_app 对业务表只有查询权限，预约、候补、违规、证书和日志经业务函数及触发器修改；设备状态列用列级权限排除，只能经 sp_set_device_status 修改。
- **并发控制**：普通预约先共享取得事务协调锁，再取用户锁、设备锁，最后校验并写入；不同用户在不同设备上的预约可并行。递补、资格变更、设备变更和定时批次排他取得协调锁，保护跨用户、跨设备的一致性。定时批次互斥，内部使用行锁及`SKIP LOCKED`；后端重试死锁与序列化失败。
- **规则更新**：设备的资质要求、开放时间和预约规则立即生效，在修改事务中复核未来预约和候补，撤销不符合规则的记录并通知，设备规则变化不记用户违规。证书吊销会撤回旧待审申请，重新申请从初级开始。

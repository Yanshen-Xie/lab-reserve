# 报告专项实验

从项目根目录运行以下 Bash 命令。先按[部署说明](../../README.md)配置 PostgreSQL 16、Node.js 20、server 依赖和库所有者连接变量。逐格验证另需 Python 3。实验输出写入当前目录的 grid.json、数据库机制.json 和测量.json，原报告记录保存在 [report 目录](../../docs/test-results/report/)。再次运行时请先保存当前目录的同名输出。

## 第 4 章的候选起点验证

```bash
python scripts/report/grid.py
```

m 为可复用的最小长度，n 为空档长度，d 是请求长度。允许的起点范围为闭区间 [a,b]。脚本先对每个起点计算左右剩余时段中短于 m 的分钟格数之和，再按损失、起点的先后顺序选取最优解。候选法比较两个端点和落入区间的两个阈值点。每组对照同时检查损失和最早起点。输出数组的前三项分别是区间数、逐格比较数和候选比较数，最后一项是结果差异数。

## 第 7 章的多会话事务实验

以下命令使用两个专用空库。首次运行时在已配置的实例中建库，后续重跑可从对应小节的初始化命令开始。初始化会重建指定库的 public 模式。示例以管理员 postgres 建库，再由 labres 执行实验。

```bash
psql -X -U postgres -d postgres -W -c 'CREATE DATABASE labreserve_sessions OWNER labres'
psql -X -U postgres -d postgres -W -c 'CREATE DATABASE labreserve_perf OWNER labres'
PGDATABASE=labreserve_sessions scripts/init_db.sh --seed
psql -X -v ON_ERROR_STOP=1 -d labreserve_sessions -f database/tests/_helpers.sql
PGDATABASE=labreserve_sessions node scripts/report/sessions.cjs
```

mvcc 依次记录并发写入前、对方提交前、对方提交后和读取事务结束后的可见行数。wait 记录阻塞关系与等待请求的处理结果。tx 对比撤销前、撤销后、外部会话、回滚到保存点和重新撤销的六项计数。实验会向专用库写入预约，并保留辅助模式 t 供复查。

## 第 8 章的查询对照

为使新建工作负载覆盖报告中的查询日期，我们将生成器的当前时刻设为北京时间 2026 年 12 月 8 日 08:00。下列命令在传给 psql 的文本中替换时间表达式，保留原始脚本。单个事务覆盖性能数据导入、触发器恢复和统计刷新。

```bash
set -eo pipefail
PGDATABASE=labreserve_perf scripts/init_db.sh --seed
sed "s/now()/timestamptz '2026-12-08 08:00:00+08'/g" database/perf/gen_bulk.sql | PGTZ=Asia/Shanghai psql -X -1 -v ON_ERROR_STOP=1 -d labreserve_perf
PGDATABASE=labreserve_perf node scripts/report/plans.cjs
```

A 至 F 依次对应周历跨度、个人记录上限、爽约阈值、设备范围、机时汇总周期和个人记录分位。每类取八组参数。A、B、D、F 切换扫描策略，C 改写过滤条件，E 对照汇总结果和原始明细。脚本先对两边结果按行序列化并排序，保留重复行，再进行七轮交替测量。每份计划均包含实际执行时间和缓冲区统计。以输出中 base 的实际数据范围和 n 的行数解释该次结果。报告实验与本次独立生成的负载分别保留，耗时按各自实例解释。

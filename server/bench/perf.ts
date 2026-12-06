/**
 * 索引与查询优化的对比测试（数据库 labreserve_perf，先执行 database/perf/gen_bulk.sql 生成约 100 万条预约）。
 *
 * 对比方式：
 *   查询类：同一份数据、同一条 SQL，分别在"正常使用索引"和"关闭索引扫描"
 *          （enable_indexscan / enable_bitmapscan / enable_indexonlyscan = off）两种设置下
 *          执行 EXPLAIN (ANALYZE, BUFFERS)，各跑 7 次取执行时间中位数。
 *   统计类：物化视图 mv_device_daily_usage 与直接在预约表上聚合对比。
 *   写入类：带全部约束、索引、触发器的 reservation 表与没有任何约束索引的裸表对比批量插入耗时。
 *   过程类：在百万级数据上连续调用 200 次 sp_create_reservation，统计单次耗时。
 * 执行计划原文保存在 docs/test-results/explain/。
 *
 * 运行：cd server && PGDATABASE=labreserve_perf npx tsx bench/perf.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(import.meta.dirname, '../..');
const outDir = resolve(root, 'docs/test-results');
const explainDir = resolve(outDir, 'explain');
mkdirSync(explainDir, { recursive: true });

const c = new pg.Client({ database: process.env.PGDATABASE ?? 'labreserve_perf' });
const rows: string[][] = [];
const md: string[] = [];

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function planNodes(plan: any): string[] {
  const out: string[] = [];
  const walk = (p: any) => {
    const name = p['Index Name'] ? `${p['Node Type']}(${p['Index Name']})` : p['Relation Name'] ? `${p['Node Type']}(${p['Relation Name']})` : p['Node Type'];
    if (/Scan/.test(p['Node Type'])) out.push(name);
    (p.Plans ?? []).forEach(walk);
  };
  walk(plan);
  return [...new Set(out)];
}

async function explain(sql: string, params: unknown[], label: string, file: string, seqOnly = false) {
  if (seqOnly) await c.query('SET enable_indexscan = off; SET enable_bitmapscan = off; SET enable_indexonlyscan = off');
  const times: number[] = [];
  let plan: any;
  for (let i = 0; i < 7; i++) {
    const r = await c.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params);
    plan = r.rows[0]['QUERY PLAN'][0];
    times.push(plan['Execution Time']);
  }
  const text = await c.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`, params);
  writeFileSync(resolve(explainDir, file), `-- ${label}\n-- ${sql.replace(/\s+/g, ' ').trim()}\n-- 参数：${JSON.stringify(params)}\n\n` +
    text.rows.map((r) => r['QUERY PLAN']).join('\n') + '\n');
  if (seqOnly) await c.query('RESET enable_indexscan; RESET enable_bitmapscan; RESET enable_indexonlyscan');
  return { ms: median(times), nodes: planNodes(plan.Plan).join('、'), rows: plan.Plan['Actual Rows'] };
}

async function compare(id: string, title: string, sql: string, params: unknown[], index: string) {
  const a = await explain(sql, params, `${id} ${title}（使用索引）`, `${id}_index.txt`);
  const b = await explain(sql, params, `${id} ${title}（关闭索引扫描）`, `${id}_seq.txt`, true);
  const speed = (b.ms / a.ms).toFixed(b.ms / a.ms >= 100 ? 0 : 1);
  rows.push([id, title, index, a.ms.toFixed(2), b.ms.toFixed(2), `${speed} 倍`]);
  console.log(`${id} ${title}：索引 ${a.ms.toFixed(2)} ms（${a.nodes}）  无索引 ${b.ms.toFixed(2)} ms（${b.nodes}）  ${speed} 倍`);
}

async function main() {
  await c.connect();
  const info = (await c.query(`SELECT count(*)::int AS n, pg_size_pretty(pg_total_relation_size('reservation')) AS size,
                                     (SELECT count(*) FROM device)::int AS devices, (SELECT count(*) FROM app_user)::int AS users
                              FROM reservation`)).rows[0];
  const ver = (await c.query('SHOW server_version')).rows[0].server_version;
  console.log(`数据量：预约 ${info.n} 条（${info.size}），设备 ${info.devices} 台，用户 ${info.users} 人`);

  const dev = (await c.query("SELECT device_id FROM device WHERE asset_no = 'ATC-EM-0001'")).rows[0].device_id;
  const user = (await c.query("SELECT user_id FROM app_user WHERE account = 'P001234'")).rows[0].user_id;
  const mgr = (await c.query("SELECT user_id FROM app_user WHERE account = 'lab_chen'")).rows[0].user_id;

  await compare('Q1', '某设备一周排期', `SELECT res_id, lower(period), upper(period), status FROM reservation
     WHERE device_id = $1 AND period && tstzrange(date_trunc('week', now()), date_trunc('week', now()) + interval '7 days')
       AND status IN ('pending', 'offered', 'approved', 'in_use', 'completed')`, [dev], 'idx_res_device_period（GiST，全部状态）');
  await compare('Q2', '我的预约（最近 20 条）', `SELECT res_id, device_id, lower(period) AS start_at, status FROM reservation
     WHERE user_id = $1 ORDER BY lower(period) DESC LIMIT 20`, [user], 'idx_res_user_start（user_id, lower(period) DESC）');
  await compare('Q3', '管理员的待审批队列', `SELECT r.res_id, r.device_id, lower(r.period) FROM reservation r
     JOIN device d ON d.device_id = r.device_id JOIN lab l ON l.lab_id = d.lab_id
     WHERE r.status = 'pending' AND l.manager_id = $1 ORDER BY lower(r.period) LIMIT 50`, [mgr], 'idx_res_pending（部分索引）');
  await compare('Q4', '爽约扫描（原写法：列上做加法）', `SELECT res_id FROM reservation
     WHERE status = 'approved' AND lower(period) + interval '15 minutes' < now()`, [], 'idx_res_approved_start（部分索引）');
  await compare('Q4b', '爽约扫描（改写：列 < 常量）', `SELECT res_id FROM reservation
     WHERE status = 'approved' AND lower(period) < now() - interval '15 minutes'`, [], 'idx_res_approved_start（部分索引）');
  await compare('Q5', '某时段是否空闲（冲突检测）', `SELECT EXISTS (SELECT 1 FROM reservation WHERE device_id = $1
     AND period && tstzrange(now() + interval '3 days', now() + interval '3 days 2 hours')
     AND status IN ('pending', 'offered', 'approved', 'in_use'))`, [dev], 'reservation_no_overlap（GiST）');

  // 统计：物化视图 vs 直接聚合
  const raw = `SELECT device_id, sum(extract(epoch FROM check_out_at - check_in_at) / 60)::int AS used_min, count(*) AS n
     FROM reservation WHERE status = 'completed' AND lower(period) >= now() - interval '30 days' AND lower(period) < now()
     GROUP BY device_id`;
  const mv = `SELECT device_id, sum(used_min)::int AS used_min, sum(n_total) AS n FROM mv_device_daily_usage
     WHERE usage_date >= current_date - 30 AND usage_date < current_date GROUP BY device_id`;
  const rawAll = `SELECT device_id, date_trunc('month', lower(period)) AS m, sum(extract(epoch FROM check_out_at - check_in_at) / 60)::int
     FROM reservation WHERE status = 'completed' GROUP BY 1, 2`;
  const mvAll = `SELECT device_id, date_trunc('month', usage_date) AS m, sum(used_min) FROM mv_device_daily_usage GROUP BY 1, 2`;
  const s1 = await explain(raw, [], 'Q6 近 30 天各设备使用时长（直接聚合）', 'Q6_raw.txt');
  const s2 = await explain(mv, [], 'Q6 近 30 天各设备使用时长（物化视图）', 'Q6_mv.txt');
  const s3 = await explain(rawAll, [], 'Q7 两年按月使用时长（直接聚合）', 'Q7_raw.txt');
  const s4 = await explain(mvAll, [], 'Q7 两年按月使用时长（物化视图）', 'Q7_mv.txt');
  rows.push(['Q6', '近 30 天各设备使用时长', '物化视图 mv_device_daily_usage', s2.ms.toFixed(2), s1.ms.toFixed(2), `${(s1.ms / s2.ms).toFixed(1)} 倍`]);
  rows.push(['Q7', '两年按月使用时长', '物化视图 mv_device_daily_usage', s4.ms.toFixed(2), s3.ms.toFixed(2), `${(s3.ms / s4.ms).toFixed(1)} 倍`]);
  console.log(`Q6 物化视图 ${s2.ms.toFixed(2)} ms，直接聚合 ${s1.ms.toFixed(2)} ms`);
  console.log(`Q7 物化视图 ${s4.ms.toFixed(2)} ms，直接聚合 ${s3.ms.toFixed(2)} ms`);
  const t0 = performance.now();
  await c.query('REFRESH MATERIALIZED VIEW CONCURRENTLY mv_device_daily_usage');
  const refreshMs = performance.now() - t0;

  // 写入代价：带约束索引触发器 vs 裸表，各插入 20000 条不重叠的未来预约，事务回滚不留数据
  const gen = (table: string) => `INSERT INTO ${table} (device_id, user_id, period, purpose, status, created_at, updated_at)
     SELECT d.device_id, $1, tstzrange(s, s + interval '30 minutes'), '写入测试', 'approved', now(), now()
     FROM (SELECT device_id FROM device ORDER BY device_id LIMIT 100) d
     CROSS JOIN generate_series(0, 199) k
     CROSS JOIN LATERAL (SELECT date_trunc('day', now()) + interval '30 days' + k * interval '1 day' + interval '20 hours' AS s) v`;
  await c.query('CREATE TABLE IF NOT EXISTS reservation_bare (LIKE reservation INCLUDING DEFAULTS)');
  const timeInsert = async (table: string) => {
    const ts: number[] = [];
    for (let i = 0; i < 5; i++) {
      await c.query('BEGIN');
      const t = performance.now();
      await c.query(gen(table), [user]);
      ts.push(performance.now() - t);
      await c.query('ROLLBACK');
    }
    return median(ts);
  };
  const wFull = await timeInsert('reservation');
  const wBare = await timeInsert('reservation_bare');
  await c.query('DROP TABLE reservation_bare');
  console.log(`写入 20000 条：完整约束 ${wFull.toFixed(0)} ms，裸表 ${wBare.toFixed(0)} ms`);

  // 业务过程在大数据量上的单次耗时
  const perfUsers = (await c.query("SELECT user_id FROM app_user WHERE account LIKE 'P%' ORDER BY user_id LIMIT 200")).rows.map((r) => r.user_id);
  const perfDevs = (await c.query("SELECT device_id FROM device WHERE asset_no LIKE 'PERF-%' AND NOT needs_approval ORDER BY device_id LIMIT 40")).rows.map((r) => r.device_id);
  const lat: number[] = [];
  await c.query('BEGIN');
  // 批量数据里每人已有不少未来预约，事务内临时放开每人上限（随事务回滚恢复）
  await c.query("UPDATE sys_param SET param_value = '100000' WHERE param_key = 'max_active_reservations'");
  for (let i = 0; i < 200; i++) {
    const day = 1 + (i % 5);
    const t = performance.now();
    await c.query(`SELECT sp_create_reservation($1, $2, date_trunc('day', now()) + $3 * interval '1 day' + interval '20 hours',
                   date_trunc('day', now()) + $3 * interval '1 day' + interval '21 hours', '延迟测试')`,
    [perfUsers[i], perfDevs[Math.floor(i / 5)], day]);
    lat.push(performance.now() - t);
  }
  await c.query('ROLLBACK');
  lat.sort((a, b) => a - b);
  const avg = lat.reduce((a, b) => a + b, 0) / lat.length;
  const p95 = lat[Math.floor(lat.length * 0.95)];
  console.log(`sp_create_reservation 200 次：平均 ${avg.toFixed(2)} ms，P95 ${p95.toFixed(2)} ms`);

  // 汇总成 Markdown
  md.push('# 索引与查询优化对比结果', '');
  md.push(`生成时间：${new Date().toISOString()}；PostgreSQL ${ver}；数据量：预约 ${info.n} 条（表与索引共 ${info.size}），设备 ${info.devices} 台，用户 ${info.users} 人。`);
  md.push('查询类每项执行 7 次取 EXPLAIN ANALYZE 执行时间的中位数；"对照"列为同一 SQL 在关闭索引扫描后的时间（Q6、Q7 为直接在预约表上聚合）。执行计划原文见 explain/ 目录。', '');
  md.push('| 编号 | 查询 | 优化手段 | 优化后 (ms) | 对照 (ms) | 提升 |', '|---|---|---|---:|---:|---:|');
  rows.forEach((r) => md.push(`| ${r.join(' | ')} |`));
  md.push('', `物化视图并发刷新（REFRESH MATERIALIZED VIEW CONCURRENTLY）一次耗时 ${refreshMs.toFixed(0)} ms，由后端每 10 分钟执行一次。`, '');
  md.push('## 写入代价', '');
  md.push(`一次插入 20000 条不重叠的预约：带排他约束、外键、CHECK、全部索引和触发器的 reservation 表耗时 ${wFull.toFixed(0)} ms，` +
    `没有任何约束和索引的裸表耗时 ${wBare.toFixed(0)} ms（各 5 次取中位数，事务回滚不留数据）。`, '');
  md.push('## 业务过程耗时', '');
  md.push(`在上述数据量下连续调用 200 次 sp_create_reservation（含资质、开放时间、停机、上限、冲突等全部检查）：` +
    `平均 ${avg.toFixed(2)} ms，P95 ${p95.toFixed(2)} ms，最大 ${lat[lat.length - 1].toFixed(2)} ms。`);
  writeFileSync(resolve(outDir, 'performance.md'), md.join('\n') + '\n');
  console.log('结果已写入 docs/test-results/performance.md');
  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

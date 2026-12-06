/**
 * 并发一致性测试。连接测试库（默认 labreserve_test），开始前用 scripts/init_db.sh --seed 重建。
 * 每个实验都用多个独立数据库连接同时发起请求，最后用 SQL 检查数据是否仍然一致。
 *
 *   C1 同一时段 100 人同时抢订：应恰好 1 人成功
 *   C2 对照组：去掉排他约束、改用"先查询再插入"，统计重复占用的次数
 *   C3 同一用户 20 个请求同时下单（上限 5 个）：应恰好 5 个成功；对照组去掉用户级锁
 *   C4 预约人取消的同时 20 人直接抢订、10 人在候补：时段最多一个占用，候补状态与预约一致
 *   C5 8 个连接同时执行定时任务：300 个过期预约恰好各判一次爽约，违规不重复
 *   C6 两名管理员同时审批同一预约：一个成功一个被拒
 *
 * 运行：cd server && npx tsx bench/concurrency.ts
 */
import { execSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const DB = process.env.TEST_PGDATABASE ?? 'labreserve_test';
const root = resolve(import.meta.dirname, '../..');
const lines: string[] = [];
const log = (s = '') => {
  console.log(s);
  lines.push(s);
};

function baseMonday(): string {
  const now8 = new Date(Date.now() + 8 * 3600_000);
  const isoDow = (now8.getUTCDay() + 6) % 7;
  const m = new Date(Date.UTC(now8.getUTCFullYear(), now8.getUTCMonth(), now8.getUTCDate() - isoDow + 14));
  return m.toISOString().slice(0, 10);
}
const BASE = baseMonday();
const ts = (day: number, hhmm: string) => {
  const d = new Date(`${BASE}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + day);
  return `${d.toISOString().slice(0, 10)}T${hhmm}:00+08:00`;
};

/** 建一个固定时钟的连接 */
async function connect(now = ts(0, '08:00')): Promise<pg.Client> {
  const c = new pg.Client({ database: DB, options: `-c app.fake_now=${now}` });
  await c.connect();
  return c;
}

async function pool(n: number, now?: string) {
  return Promise.all(Array.from({ length: n }, () => connect(now)));
}

/** 让所有连接同时开始：先全部就绪，再在同一时刻放行 */
async function together<T>(clients: pg.Client[], fn: (c: pg.Client, i: number) => Promise<T>) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const tasks = clients.map(async (c, i) => {
    await gate;
    try {
      return { ok: true as const, value: await fn(c, i) };
    } catch (e) {
      return { ok: false as const, code: (e as { code?: string }).code ?? 'ERR', msg: (e as Error).message };
    }
  });
  release();
  return Promise.all(tasks);
}

async function main() {
  log(`并发一致性测试  数据库 ${DB}  测试时钟第 0 天 = ${BASE}（周一）`);
  log(`运行时间 ${new Date().toISOString()}`);
  execSync('bash scripts/init_db.sh --seed', { cwd: root, env: { ...process.env, PGDATABASE: DB }, stdio: 'pipe' });

  const admin = await connect();
  const q = async (sql: string, p: unknown[] = []) => (await admin.query(sql, p)).rows;
  const sem = (await q("SELECT device_id FROM device WHERE asset_no = 'ATC-EM-0001'"))[0].device_id as number;

  // 准备 100 名具备扫描电镜资质的测试用户
  await q(`INSERT INTO app_user (account, name, role, dept_id, password_hash)
           SELECT 'bench' || g, '压测用户' || g, 'student', 1, 'x' FROM generate_series(1, 100) g`);
  await q(`INSERT INTO user_cert (user_id, cert_type_id, level, issued_at, expires_at)
           SELECT u.user_id, c.cert_type_id, CASE c.code WHEN 'EM' THEN 2 ELSE 1 END, now() - interval '1 day', now() + interval '2 years'
           FROM app_user u CROSS JOIN cert_type c WHERE u.account LIKE 'bench%' AND c.code IN ('SAFE', 'EM')`);
  const users = (await q("SELECT user_id FROM app_user WHERE account LIKE 'bench%' ORDER BY user_id")).map((r) => r.user_id as number);
  const clients = await pool(100);

  // ---------------- C1 ----------------
  log('\n[C1] 100 个连接同时预约同一设备同一时段，重复 20 轮');
  let c1Bad = 0;
  const c1Stats: string[] = [];
  for (let round = 0; round < 20; round++) {
    const day = 1 + Math.floor(round / 5);
    const hour = 8 + (round % 5) * 2;
    const s = ts(day, `${String(hour).padStart(2, '0')}:00`);
    const e = ts(day, `${String(hour + 1).padStart(2, '0')}:00`);
    const t0 = performance.now();
    const res = await together(clients, (c, i) =>
      c.query('SELECT sp_create_reservation($1, $2, $3, $4, $5)', [users[i], sem, s, e, '并发抢订']),
    );
    const ms = performance.now() - t0;
    const ok = res.filter((r) => r.ok).length;
    const conflict = res.filter((r) => !r.ok && r.code === 'LR409').length;
    const other = res.length - ok - conflict;
    if (ok !== 1 || other !== 0) {
      c1Bad++;
      const codes = [...new Set(res.filter((r) => !r.ok && r.code !== 'LR409').map((r) => (r.ok ? '' : r.code)))];
      log(`  异常轮：第 ${round + 1} 轮 成功 ${ok}，冲突 ${conflict}，其他错误 ${other}（${codes.join('、')}）`);
    }
    c1Stats.push(`第${String(round + 1).padStart(2)}轮 成功 ${ok}，冲突 ${conflict}，其他错误 ${other}，耗时 ${ms.toFixed(0)} ms`);
  }
  c1Stats.slice(0, 3).forEach((l) => log('  ' + l));
  log('  ……');
  c1Stats.slice(-2).forEach((l) => log('  ' + l));
  const overlap = await q(`SELECT count(*)::int AS n FROM reservation a JOIN reservation b
    ON a.device_id = b.device_id AND a.res_id < b.res_id AND a.period && b.period
    WHERE a.status IN ('pending','offered','approved','in_use') AND b.status IN ('pending','offered','approved','in_use')`);
  log(`  结论：20 轮中不满足"恰好 1 人成功"的轮数 = ${c1Bad}；全库重叠占用对数 = ${overlap[0].n}`);

  // ---------------- C2 ----------------
  log('\n[C2] 对照组：没有排他约束，应用层"先查询有无重叠、再插入"，100 个连接同时执行，重复 20 轮');
  await q('CREATE TABLE IF NOT EXISTS naive_reservation (id serial PRIMARY KEY, device_id int, user_id int, period tstzrange)');
  await q('TRUNCATE naive_reservation');
  let doubleRounds = 0;
  let extra = 0;
  for (let round = 0; round < 20; round++) {
    const period = `[${ts(10 + round, '08:00')},${ts(10 + round, '09:00')})`;
    const res = await together(clients, async (c, i) => {
      await c.query('BEGIN');
      const hit = await c.query('SELECT 1 FROM naive_reservation WHERE device_id = $1 AND period && $2::tstzrange', [sem, period]);
      if (hit.rowCount === 0) {
        await c.query('INSERT INTO naive_reservation (device_id, user_id, period) VALUES ($1, $2, $3)', [sem, users[i], period]);
      }
      await c.query('COMMIT');
      return hit.rowCount === 0;
    });
    const ok = res.filter((r) => r.ok && r.value).length;
    if (ok > 1) doubleRounds++;
    extra += Math.max(0, ok - 1);
  }
  log(`  结论：20 轮中出现重复占用的轮数 = ${doubleRounds}，多出来的重复预约共 ${extra} 条`);
  await q('DROP TABLE naive_reservation');

  // ---------------- C3 ----------------
  log('\n[C3] 同一用户 20 个连接同时预约 20 个不同时段（每人同时生效上限 5 个）');
  const one = users[99];
  // 第 1–3 天的奇数整点（与 C1 用过的偶数整点错开）
  const c3Clients = clients.slice(0, 20);
  const c3Run = async (fn: string) => {
    await q("UPDATE reservation SET status = 'cancelled' WHERE user_id = $1 AND status = 'approved'", [one]);
    const res = await together(c3Clients, (c, i) => {
      const day = 1 + Math.floor(i / 7);
      const h = 9 + (i % 7) * 2;
      return c.query(`SELECT ${fn}($1, $2, $3, $4, $5)`, [one, sem, ts(day, `${String(h).padStart(2, '0')}:00`),
        ts(day, `${String(h + 1).padStart(2, '0')}:00`), '同一人并发']);
    });
    const n = (await q("SELECT count(*)::int AS n FROM reservation WHERE user_id = $1 AND status = 'approved'", [one]))[0].n;
    return { ok: res.filter((r) => r.ok).length, n };
  };
  const withLock = await c3Run('sp_create_reservation');
  // 对照组：复制一份去掉 pg_advisory_xact_lock(1, …) 这一行的过程
  const def = (await q("SELECT pg_get_functiondef('sp_create_reservation(int,int,timestamptz,timestamptz,text)'::regprocedure) AS d"))[0].d as string;
  const noLock = def
    .replace('sp_create_reservation(', 'bench_create_reservation_nolock(')
    .replace(/PERFORM pg_advisory_xact_lock\(1, p_actor\);/, '-- 对照组：去掉用户级锁');
  await q(noLock);
  let worst = 0;
  for (let k = 0; k < 10; k++) worst = Math.max(worst, (await c3Run('bench_create_reservation_nolock')).n);
  await q('DROP FUNCTION bench_create_reservation_nolock(int,int,timestamptz,timestamptz,text)');
  log(`  有用户级锁：成功 ${withLock.ok} 个，最终生效 ${withLock.n} 个`);
  log(`  对照组（去掉锁，重复 10 次取最多）：最终生效 ${worst} 个`);

  // ---------------- C4 ----------------
  log('\n[C4] 预约人取消的同时，20 人直接抢订同一时段，另有 10 人在候补，重复 10 轮');
  let c4Bad = 0;
  const c4Detail: string[] = [];
  for (let round = 0; round < 10; round++) {
    const day = 7 + Math.floor(round / 5);
    const h = 8 + (round % 5) * 2;
    const s = ts(day, `${String(h).padStart(2, '0')}:00`);
    const e = ts(day, `${String(h + 2).padStart(2, '0')}:00`);
    const owner = users[0];
    await q("UPDATE reservation SET status = 'cancelled' WHERE user_id = $1 AND status = 'approved'", [owner]);
    const r = (await q('SELECT sp_create_reservation($1, $2, $3, $4, $5) AS id', [owner, sem, s, e, '原预约']))[0].id;
    for (let i = 1; i <= 10; i++) await q('SELECT sp_join_waitlist($1, $2, $3, $4, $5)', [users[i], sem, s, e, '候补']);
    const res = await together(clients.slice(0, 21), (c, i) =>
      i === 0
        ? c.query('SELECT sp_cancel_reservation($1, $2)', [owner, r])
        : c.query('SELECT sp_create_reservation($1, $2, $3, $4, $5)', [users[20 + i], sem, s, e, '直接抢订']),
    );
    const direct = res.slice(1).filter((x) => x.ok).length;
    const unexpected = res.filter((x) => !x.ok && x.code !== 'LR409').length;
    const active = (await q(`SELECT count(*)::int AS n FROM reservation WHERE device_id = $1 AND period && tstzrange($2, $3)
      AND status IN ('pending','offered','approved','in_use')`, [sem, s, e]))[0].n;
    const offered = (await q(`SELECT count(*)::int AS n FROM waitlist_entry WHERE device_id = $1 AND period && tstzrange($2, $3)
      AND status = 'offered'`, [sem, s, e]))[0].n;
    const offeredRes = (await q(`SELECT count(*)::int AS n FROM reservation WHERE device_id = $1 AND period && tstzrange($2, $3)
      AND status = 'offered'`, [sem, s, e]))[0].n;
    const codes = res.filter((x) => !x.ok && x.code !== 'LR409').map((x) => (x.ok ? '' : x.code));
    if (codes.length) c4Detail.push(`    非预期错误码：${[...new Set(codes)].join('、')}${res[0].ok ? '' : '（取消本身失败）'}`);
    const okRound = active === 1 && offered === offeredRes && unexpected === 0 && direct + offeredRes === 1;
    if (!okRound) c4Bad++;
    c4Detail.push(`第${String(round + 1).padStart(2)}轮 直接抢到 ${direct} 人，候补顺延 ${offeredRes} 人，时段内占用 ${active} 条，非预期错误 ${unexpected}`);
    // 清理，给下一轮腾出候补名额
    await q(`UPDATE waitlist_entry SET status = 'cancelled', closed_at = fn_now() WHERE device_id = $1 AND status = 'waiting'`, [sem]);
    await q(`UPDATE reservation SET status = 'cancelled' WHERE device_id = $1 AND status = 'offered'`, [sem]);
    await q(`UPDATE waitlist_entry SET status = 'declined', closed_at = fn_now() WHERE device_id = $1 AND status = 'offered'`, [sem]);
  }
  c4Detail.forEach((l) => log('  ' + l));
  log(`  结论：不满足"恰好一个占用、候补记录与预约一致、没有非预期错误"的轮数 = ${c4Bad}`);

  // ---------------- C5 ----------------
  log('\n[C5] 8 个连接同时执行定时任务 sp_run_jobs()');
  await q("UPDATE reservation SET status = 'cancelled' WHERE status IN ('approved', 'pending', 'offered')");
  await q('TRUNCATE violation CASCADE');
  await q('DELETE FROM user_suspension');
  await q("UPDATE waitlist_entry SET status = 'cancelled', closed_at = fn_now() WHERE status IN ('waiting', 'offered')");
  // 300 个已确认的预约，第 1 天 08:00–20:00 之间，分布在 15 台设备上
  await q(`INSERT INTO reservation (device_id, user_id, period, purpose, status, created_at, updated_at)
           SELECT d.device_id, u.user_id,
                  tstzrange($1::timestamptz + (g % 20) * interval '30 minutes', $1::timestamptz + (g % 20 + 1) * interval '30 minutes'),
                  '定时任务压测', 'approved', fn_now(), fn_now()
           FROM generate_series(0, 299) g
           JOIN LATERAL (SELECT device_id FROM device ORDER BY device_id OFFSET (g / 20) LIMIT 1) d ON true
           JOIN LATERAL (SELECT user_id FROM app_user WHERE account LIKE 'bench%' ORDER BY user_id OFFSET g / 3 LIMIT 1) u ON true`,
  [ts(1, '08:00')]);
  const late = await pool(8, ts(2, '08:00'));
  const jobs = await together(late, (c) => c.query('SELECT sp_run_jobs() AS r'));
  const counted = jobs.reduce((acc, r) => acc + (r.ok ? (r.value.rows[0].r.no_show as number) : 0), 0);
  const errors = jobs.filter((r) => !r.ok).length;
  const vio = (await q("SELECT count(*)::int AS n, count(DISTINCT res_id)::int AS d FROM violation WHERE vio_type = 'NO_SHOW'"))[0];
  log(`  各连接处理数 = [${jobs.map((r) => (r.ok ? r.value.rows[0].r.no_show : 'x')).join(', ')}]，合计 ${counted}，出错 ${errors}`);
  log(`  爽约违规 ${vio.n} 条，涉及不同预约 ${vio.d} 个（应均为 300）`);
  await Promise.all(late.map((c) => c.end()));

  // ---------------- C6 ----------------
  log('\n[C6] 两名管理员同时审批同一条待审批预约，重复 10 轮');
  const tem = (await q("SELECT device_id FROM device WHERE asset_no = 'ATC-EM-0002'"))[0].device_id;
  const temUser = (await q("SELECT user_id FROM app_user WHERE account = '24310104'"))[0].user_id;
  const mgrs = (await q("SELECT user_id FROM app_user WHERE account IN ('lab_chen', 'admin') ORDER BY account"))
    .map((r) => r.user_id as number);
  let c6Bad = 0;
  for (let round = 0; round < 10; round++) {
    await q("UPDATE reservation SET status = 'cancelled' WHERE user_id = $1 AND status IN ('approved', 'pending')", [temUser]);
    const r = (await q('SELECT sp_create_reservation($1, $2, $3, $4, $5) AS id',
      [temUser, tem, ts(1 + (round % 4), '08:00'), ts(1 + (round % 4), '10:00'), '审批并发']))[0].id;
    const res = await together(clients.slice(0, 2), (c, i) =>
      c.query('SELECT sp_review_reservation($1, $2, $3, $4)', [mgrs[i], r, i === 0, i === 0 ? null : '驳回']),
    );
    const ok = res.filter((x) => x.ok).length;
    const logs = (await q("SELECT count(*)::int AS n FROM reservation_log WHERE res_id = $1 AND from_status = 'pending'", [r]))[0].n;
    if (ok !== 1 || logs !== 1) c6Bad++;
  }
  log(`  结论：不满足"恰好一次审批生效、只有一条审批日志"的轮数 = ${c6Bad}`);

  await Promise.all(clients.map((c) => c.end()));
  await admin.end();

  const out = resolve(root, 'docs/test-results');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, 'concurrency.txt'), lines.join('\n') + '\n');
  log(`\n结果已写入 docs/test-results/concurrency.txt`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

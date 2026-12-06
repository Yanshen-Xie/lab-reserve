/**
 * 接口层压测（autocannon）。在进程内启动后端（应用账号连库），对常用读接口施压，
 * 再用 100 个并发 HTTP 请求抢同一时段，验证经过完整接口链路后仍只有 1 个成功。
 *
 * 运行：cd server && PGDATABASE=labreserve_perf npx tsx bench/http_load.ts
 * 结果写入 docs/test-results/http-load.md
 */
import autocannon from 'autocannon';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from '../src/app.js';
import { pool, query, queryOne } from '../src/db.js';

const root = resolve(import.meta.dirname, '../..');
const app = await buildApp({ logger: false });
await app.listen({ host: '127.0.0.1', port: 0 });
const addr = app.server.address();
const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

async function login(account: string) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account, password: '123456' }) });
  return (await r.json()).token as string;
}

const info = await queryOne<{ n: number }>('SELECT count(*)::int AS n FROM reservation');
const stu = await login('24310101');
const mgr = await login('lab_chen');
const sem = (await queryOne<{ id: number }>("SELECT device_id AS id FROM device WHERE asset_no = 'ATC-EM-0001'"))!.id;
const monday = (await queryOne<{ d: string }>("SELECT to_char(date_trunc('week', now() AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD') AS d"))!.d;

const cases = [
  { name: '设备列表（含资质判断、利用率视图）', path: '/api/devices', token: stu },
  { name: '一周排期', path: `/api/devices/${sem}/schedule?from=${monday}&days=7`, token: stu },
  { name: '我的预约（分页）', path: '/api/reservations/mine?scope=history&page=1&pageSize=10', token: stu },
  { name: '设备详情', path: `/api/devices/${sem}`, token: stu },
  { name: '管理员待审批队列', path: '/api/manage/reservations?status=pending', token: mgr },
];

const lines: string[] = [];
lines.push('# 接口层压测结果', '');
lines.push(`生成时间：${new Date().toISOString()}；数据库 ${process.env.PGDATABASE}（预约 ${info?.n} 条）；后端以 ${(await queryOne<{ u: string }>('SELECT current_user AS u'))?.u} 身份连库。`);
lines.push('每项 50 个并发连接持续 10 秒（autocannon），延迟单位毫秒。', '');
lines.push('| 接口 | 请求/秒 | 平均延迟 | P50 | P97.5 | P99 | 错误数 |', '|---|---:|---:|---:|---:|---:|---:|');
for (const c of cases) {
  const r = await autocannon({ url: base + c.path, connections: 50, duration: 10, headers: { authorization: `Bearer ${c.token}` } });
  const bad = r.non2xx + r.errors;
  lines.push(`| ${c.name} | ${r.requests.average.toFixed(0)} | ${r.latency.average.toFixed(1)} | ${r.latency.p50} | ${r.latency.p97_5} | ${r.latency.p99} | ${bad} |`);
  console.log(c.name, r.requests.average, r.latency.p99, bad);
}

// 端到端并发抢订：100 个用户同时通过 HTTP 预约同一时段
// 批量生成的性能用户没有真实口令，先给其中 100 人设置口令 123456（用库所有者账号，测完不影响其他测试）
const ownerPool = new (await import('pg')).default.Pool({ database: process.env.PGDATABASE, user: process.env.PGUSER, password: process.env.PGPASSWORD });
await ownerPool.query(`UPDATE app_user SET password_hash = crypt('123456', gen_salt('bf', 4))
                       WHERE user_id IN (SELECT user_id FROM app_user WHERE account LIKE 'P%' ORDER BY user_id LIMIT 100)`);
const users = await query<{ account: string }>("SELECT account FROM app_user WHERE account LIKE 'P%' ORDER BY user_id LIMIT 100");
const tokens = await Promise.all(users.map((u) => login(u.account)));
const slot = await queryOne<{ s: string; e: string }>(
  `SELECT to_char(d + time '21:00', 'YYYY-MM-DD"T"HH24:MI:SS+08:00') AS s, to_char(d + time '22:00', 'YYYY-MM-DD"T"HH24:MI:SS+08:00') AS e
   FROM (SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date + 3 AS d) x`);
const dev = (await queryOne<{ id: number }>("SELECT device_id AS id FROM device WHERE asset_no LIKE 'PERF-%' AND NOT needs_approval ORDER BY device_id LIMIT 1"))!.id;
// 压测用户在批量数据里已有不少未来预约，临时放宽每人上限（测完恢复）
await ownerPool.query("UPDATE sys_param SET param_value = '100000' WHERE param_key = 'max_active_reservations'");
const t0 = performance.now();
const results = await Promise.all(tokens.map((tk) => fetch(`${base}/api/reservations`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tk}` },
  body: JSON.stringify({ deviceId: dev, start: slot!.s, end: slot!.e, purpose: '接口并发测试' }),
}).then((r) => r.status)));
const ms = performance.now() - t0;
const ok = results.filter((s) => s === 201).length;
const conflict = results.filter((s) => s === 409).length;
await ownerPool.query("DELETE FROM reservation_log WHERE res_id IN (SELECT res_id FROM reservation WHERE purpose = '接口并发测试')");
await ownerPool.query("DELETE FROM notification WHERE res_id IN (SELECT res_id FROM reservation WHERE purpose = '接口并发测试')");
await ownerPool.query("DELETE FROM reservation WHERE purpose = '接口并发测试'");
await ownerPool.query("UPDATE sys_param SET param_value = '5' WHERE param_key = 'max_active_reservations'");
await ownerPool.end();
lines.push('', '## 经接口的并发抢订', '');
lines.push(`100 个不同用户同时向 POST /api/reservations 提交同一设备同一时段：返回 201 的 ${ok} 个，返回 409 的 ${conflict} 个，其他 ${results.length - ok - conflict} 个，总耗时 ${ms.toFixed(0)} ms。测试数据已删除。`);
console.log('并发抢订', ok, conflict, ms);

writeFileSync(resolve(root, 'docs/test-results/http-load.md'), lines.join('\n') + '\n');
await app.close();
await pool.end();
console.log('结果已写入 docs/test-results/http-load.md');

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 读取 server/.env（已存在的环境变量优先，不覆盖）
const envFile = resolve(serverRoot, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

function num(name: string, def: number): number {
  const v = process.env[name];
  return v === undefined || v === '' ? def : Number(v);
}

export const config = {
  host: process.env.HOST ?? '127.0.0.1',
  port: num('PORT', 3180),
  jwtSecret: process.env.JWT_SECRET ?? 'please-change-me',
  tokenTtl: '12h',
  jobIntervalMs: num('JOB_INTERVAL_MS', 60_000),
  statsRefreshMs: num('STATS_REFRESH_MS', 10 * 60_000),
  // 仅测试环境使用：把数据库时钟固定在指定时刻（对应 SQL 里的 app.fake_now）
  fakeNow: process.env.FAKE_NOW ?? '',
  webDist: resolve(serverRoot, '../web/dist'),
  // 后端使用权限受限的应用账号（见 database/00_roles.sql、09_security.sql）；
  // 未配置时退回 PGUSER（库的所有者），仅用于开发
  db: {
    host: process.env.PGHOST ?? '127.0.0.1',
    port: num('PGPORT', 5432),
    user: process.env.APP_PGUSER || process.env.PGUSER || 'labres_app',
    password: (process.env.APP_PGUSER ? process.env.APP_PGPASSWORD : process.env.PGPASSWORD) ?? '',
    database: process.env.PGDATABASE ?? 'labreserve',
    max: num('PGPOOL_MAX', 20),
  },
};

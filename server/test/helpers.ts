import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { pool } from '../src/db.js';

/** 重建测试库（结构 + 基础演示数据），每个测试文件开始时调用一次，保证文件之间互不影响 */
export function resetDb() {
  execSync('bash scripts/init_db.sh --seed', {
    cwd: resolve(import.meta.dirname, '../..'),
    env: process.env,
    stdio: 'pipe',
  });
}

/** 测试时钟：ts(1, '10:00') 表示第 1 天（周二）10:00 北京时间 */
export function ts(day: number, hhmm: string): string {
  const d = new Date(`${process.env.BASE_MONDAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + day);
  return `${d.toISOString().slice(0, 10)}T${hhmm}:00+08:00`;
}

export interface Res {
  status: number;
  body: any;
}

export class Client {
  constructor(private app: FastifyInstance, public token?: string) {}
  private async send(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown): Promise<Res> {
    const r = await this.app.inject({
      method,
      url,
      payload: payload as never,
      headers: this.token ? { authorization: `Bearer ${this.token}` } : {},
    });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  }
  get = (url: string) => this.send('GET', url);
  post = (url: string, body: unknown = {}) => this.send('POST', url, body);
  put = (url: string, body: unknown) => this.send('PUT', url, body);
  del = (url: string) => this.send('DELETE', url);
}

export async function setup() {
  resetDb();
  const app = await buildApp({ logger: false });
  const anon = new Client(app);
  const login = async (account: string, password = '123456') => {
    const r = await anon.post('/api/auth/login', { account, password });
    if (r.status !== 200) throw new Error(`登录失败 ${account}: ${JSON.stringify(r.body)}`);
    return new Client(app, r.body.token);
  };
  // 拨钟接口同样需要登录，用系统管理员的令牌调用
  const admin = await login('admin');
  const setClock = async (day: number, hhmm: string) => {
    const r = await admin.post('/api/test/clock', { now: ts(day, hhmm) });
    if (r.status !== 200) throw new Error('拨钟失败');
  };
  const deviceId = async (asset: string) => {
    const r = await pool.query('SELECT device_id FROM device WHERE asset_no = $1', [asset]);
    return r.rows[0].device_id as number;
  };
  const userId = async (account: string) => {
    const r = await pool.query('SELECT user_id FROM app_user WHERE account = $1', [account]);
    return r.rows[0].user_id as number;
  };
  const teardown = async () => {
    await app.close();
    await pool.end();
  };
  return { app, anon, admin, login, setClock, deviceId, userId, teardown };
}

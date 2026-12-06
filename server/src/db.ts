import pg from 'pg';
import { config } from './config.js';

// timestamptz 按 ISO 字符串返回，前端统一用 dayjs 解析；bigint（预约号等）转成 number
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

// 测试环境：通过连接参数把数据库时钟拨到 FAKE_NOW（对应 SQL 里的 app.fake_now）
const clockOption = (ts: string) => (ts ? `-c app.fake_now=${ts}` : undefined);

export const pool = new pg.Pool({ ...config.db, options: clockOption(config.fakeNow) });

/** 仅测试使用：修改数据库时钟。新连接通过连接参数生效，已建立的空闲连接逐个设置 */
export async function setFakeNow(ts: string): Promise<void> {
  (pool as unknown as { options: { options?: string } }).options.options = clockOption(ts);
  const clients: pg.PoolClient[] = [];
  try {
    for (let i = 0; i < pool.totalCount; i++) clients.push(await pool.connect());
    await Promise.all(clients.map((c) => c.query("SELECT set_config('app.fake_now', $1, false)", [ts])));
  } finally {
    clients.forEach((c) => c.release());
  }
}

// 死锁、序列化失败属于可重试错误：单条语句自动提交，失败时整条回滚，重试是安全的
const RETRYABLE = new Set(['40P01', '40001']);

export async function query<T extends pg.QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await pool.query<T>(sql, params);
      return res.rows;
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (!RETRYABLE.has(code) || attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 10 * attempt + Math.random() * 20));
    }
  }
}

export async function queryOne<T extends pg.QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await query<T>(sql, params);
  return rows[0];
}

/** 在一个事务里执行若干语句，出错自动回滚 */
export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

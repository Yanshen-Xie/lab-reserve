import type { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { ApiError, badRequest } from '../errors.js';
import { text, z } from '../validate.js';

// 登录失败限流：同一账号 10 分钟内失败 5 次后暂时拒绝登录（进程内计数，重启清零）
const FAIL_WINDOW_MS = 10 * 60_000;
const FAIL_LIMIT = 5;
const failures = new Map<string, number[]>();

function recentFailures(account: string) {
  const now = Date.now();
  const list = (failures.get(account) ?? []).filter((t) => now - t < FAIL_WINDOW_MS);
  failures.set(account, list);
  return list;
}

export default async function authRoutes(app: FastifyInstance) {
  app.post('/api/auth/login', async (req) => {
    const body = z.object({ account: text(1, 20), password: z.string().min(1).max(64) }).parse(req.body);
    if (recentFailures(body.account).length >= FAIL_LIMIT) {
      throw new ApiError(429, 'TOO_MANY_ATTEMPTS', '登录失败次数过多，请 10 分钟后再试');
    }
    // 口令用 pgcrypto 的 bcrypt 哈希比对，明文不出数据库
    const user = await queryOne(
      `SELECT user_id, account, name, role, dept_id, is_active FROM app_user
       WHERE account = $1 AND password_hash = crypt($2, password_hash)`,
      [body.account, body.password],
    );
    if (!user) {
      recentFailures(body.account).push(Date.now());
      throw new ApiError(401, 'LOGIN_FAILED', '账号或密码错误');
    }
    failures.delete(body.account);
    if (!user.is_active) throw new ApiError(403, 'DISABLED', '账号已停用，请联系管理员');
    const token = app.jwt.sign({ uid: user.user_id });
    return { token, user };
  });

  app.get('/api/auth/me', async (req) => {
    const uid = req.user.user_id;
    const [user, credit, unread, managedLabs] = await Promise.all([
      queryOne(
        `SELECT u.user_id, u.account, u.name, u.role, u.dept_id, d.name AS dept_name, u.email, u.phone
         FROM app_user u JOIN department d ON d.dept_id = u.dept_id WHERE u.user_id = $1`,
        [uid],
      ),
      queryOne('SELECT recent_points, recent_count, suspended_until, credit_state FROM v_user_credit WHERE user_id = $1', [uid]),
      queryOne<{ n: number }>('SELECT count(*)::int AS n FROM notification WHERE user_id = $1 AND NOT is_read', [uid]),
      query('SELECT lab_id, name FROM lab WHERE manager_id = $1 ORDER BY lab_id', [uid]),
    ]);
    return { ...user, credit, unread: unread?.n ?? 0, managedLabs };
  });

  app.post('/api/auth/password', async (req) => {
    const body = z
      .object({ oldPassword: z.string().min(1), newPassword: z.string().min(6).max(64) })
      .parse(req.body);
    if (body.oldPassword === body.newPassword) throw badRequest('新密码不能与旧密码相同');
    const rows = await query(
      `UPDATE app_user SET password_hash = crypt($3, gen_salt('bf', 8))
       WHERE user_id = $1 AND password_hash = crypt($2, password_hash) RETURNING user_id`,
      [req.user.user_id, body.oldPassword, body.newPassword],
    );
    if (rows.length === 0) throw badRequest('旧密码不正确');
    return { ok: true };
  });
}

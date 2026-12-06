import type { FastifyInstance, FastifyRequest } from 'fastify';
import fjwt from '@fastify/jwt';
import fp from './fp.js';
import { config } from './config.js';
import { queryOne } from './db.js';
import { ApiError, forbidden } from './errors.js';

export type Role = 'student' | 'teacher' | 'lab_admin' | 'sys_admin';

export interface CurrentUser {
  user_id: number;
  account: string;
  name: string;
  role: Role;
  dept_id: number;
}

// 令牌里只放用户编号；request.user 是每次请求回库查到的当前用户
declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { uid: number };
    user: CurrentUser;
  }
}

/**
 * 鉴权插件：校验 Bearer 令牌，并且每次请求都回库确认账号仍然有效，
 * 这样管理员停用账号或修改角色后立刻生效，不必等令牌过期。
 */
export const authPlugin = fp(async (app: FastifyInstance) => {
  await app.register(fjwt, { secret: config.jwtSecret, sign: { expiresIn: config.tokenTtl } });

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/auth/login') || req.url.startsWith('/api/health')) return;
    let payload: { uid: number };
    try {
      payload = await req.jwtVerify<{ uid: number }>();
    } catch {
      throw new ApiError(401, 'UNAUTHORIZED', '请先登录');
    }
    const user = await queryOne<CurrentUser & { is_active: boolean }>(
      'SELECT user_id, account, name, role, dept_id, is_active FROM app_user WHERE user_id = $1',
      [payload.uid],
    );
    if (!user || !user.is_active) throw new ApiError(401, 'UNAUTHORIZED', '账号不存在或已停用');
    req.user = user;
  });
});

/** 要求当前用户具有指定角色之一 */
export function requireRole(req: FastifyRequest, ...roles: Role[]) {
  if (!roles.includes(req.user.role)) throw forbidden();
}

export const isAdmin = (req: FastifyRequest) => req.user.role === 'lab_admin' || req.user.role === 'sys_admin';

/** 当前用户能否管理指定设备（系统管理员，或设备所在实验室负责人），与数据库 fn_can_manage_device 一致 */
export async function canManageDevice(req: FastifyRequest, deviceId: number): Promise<boolean> {
  const row = await queryOne<{ ok: boolean }>('SELECT fn_can_manage_device($1, $2) AS ok', [req.user.user_id, deviceId]);
  return !!row?.ok;
}

/** 当前用户能否管理指定实验室 */
export async function canManageLab(req: FastifyRequest, labId: number): Promise<boolean> {
  if (req.user.role === 'sys_admin') return true;
  if (req.user.role !== 'lab_admin') return false;
  const row = await queryOne('SELECT 1 FROM lab WHERE lab_id = $1 AND manager_id = $2', [labId, req.user.user_id]);
  return !!row;
}

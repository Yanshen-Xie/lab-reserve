import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

/** 后端主动抛出的业务错误 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const notFound = (msg = '对象不存在') => new ApiError(404, 'NOT_FOUND', msg);
export const forbidden = (msg = '没有权限执行此操作') => new ApiError(403, 'FORBIDDEN', msg);
export const badRequest = (msg: string) => new ApiError(400, 'BAD_REQUEST', msg);

// 存储过程抛出的自定义 SQLSTATE 与 HTTP 状态码的对应关系
const SQLSTATE_HTTP: Record<string, number> = {
  LR400: 400,
  LR401: 401,
  LR403: 403,
  LR404: 404,
  LR409: 409,
};

// 数据库完整性约束被触发时给用户看的提示（正常情况下存储过程会先拦下，这里是兜底）
const PG_CONSTRAINT_MSG: Record<string, [number, string]> = {
  '23505': [409, '数据重复：已存在相同的记录'],
  '23503': [400, '引用的数据不存在'],
  '23514': [400, '数据不符合约束条件'],
  '23P01': [409, '时段冲突：与已有记录重叠'],
  '22P02': [400, '参数格式不正确'],
  '22007': [400, '日期时间格式不正确'],
  '22008': [400, '日期时间超出范围'],
};

export function errorHandler(err: FastifyError & { code?: string }, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof ApiError) {
    return reply.status(err.status).send({ error: err.code, message: err.message });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const field = first.path.join('.');
    return reply.status(400).send({ error: 'VALIDATION', message: field ? `${field}：${first.message}` : first.message });
  }
  const code = err.code ?? '';
  if (code in SQLSTATE_HTTP) {
    return reply.status(SQLSTATE_HTTP[code]).send({ error: code, message: err.message });
  }
  if (code in PG_CONSTRAINT_MSG) {
    const [status, message] = PG_CONSTRAINT_MSG[code];
    req.log.warn({ err }, 'constraint violation');
    return reply.status(status).send({ error: code, message });
  }
  if (err.statusCode && err.statusCode < 500) {
    return reply.status(err.statusCode).send({ error: err.code ?? 'BAD_REQUEST', message: err.message });
  }
  req.log.error({ err }, 'unhandled error');
  return reply.status(500).send({ error: 'INTERNAL', message: '服务器内部错误' });
}

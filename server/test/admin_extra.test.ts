// 登录限流、应用账号权限、管理员查用户与吊销资质、基础数据维护
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { setup, ts, type Client } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
let chen: Client;
let stu: Client;

beforeAll(async () => {
  env = await setup();
  chen = await env.login('lab_chen');
  stu = await env.login('24310101');
});
afterAll(async () => env.teardown());

describe('应用账号', () => {
  it('后端以受限的 labres_app 身份连接数据库', async () => {
    const r = await pool.query('SELECT current_user AS u');
    expect(r.rows[0].u).toBe('labres_app');
  });
  it('即使后端代码出错直接写预约表，也会被数据库拒绝', async () => {
    await expect(pool.query("UPDATE reservation SET status = 'cancelled'")).rejects.toMatchObject({ code: '42501' });
  });
});

describe('登录限流', () => {
  it('同一账号连续失败 5 次后，第 6 次即使密码正确也被拒绝（429），其他账号不受影响', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await env.anon.post('/api/auth/login', { account: '24340401', password: 'wrong' })).status).toBe(401);
    }
    const r = await env.anon.post('/api/auth/login', { account: '24340401', password: '123456' });
    expect(r.status).toBe(429);
    expect(r.body.message).toContain('10 分钟');
    expect((await env.anon.post('/api/auth/login', { account: '24340402', password: '123456' })).status).toBe(200);
  });
});

describe('管理员查用户与吊销资质', () => {
  it('设备管理员可以按学号查用户，学生不可以', async () => {
    const r = await chen.get('/api/manage/users?q=2431');
    expect(r.status).toBe(200);
    expect(r.body.length).toBe(5);
    expect((await stu.get('/api/manage/users?q=2431')).status).toBe(403);
  });
  it('吊销电镜证后，该用户未开始的电镜预约被撤销', async () => {
    const sem = await env.deviceId('ATC-EM-0001');
    const res = await stu.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '11:00'), purpose: '形貌' });
    expect(res.status).toBe(201);
    const uid = await env.userId('24310101');
    const certs = await chen.get(`/api/manage/users/${uid}/certs`);
    const em = certs.body.find((c: any) => c.code === 'EM');
    const r = await chen.post(`/api/manage/users/${uid}/certs/${em.cert_type_id}/revoke`, { reason: '违规操作导致样品台污染' });
    expect(r.status).toBe(200);
    expect(r.body.revoked).toBe(1);
    expect((await stu.get(`/api/reservations/${res.body.res_id}`)).body.status).toBe('revoked');
  });
});

describe('基础数据维护', () => {
  it('设备管理员不能维护基础数据', async () => {
    expect((await chen.post('/api/admin/categories', { name: '新分类' })).status).toBe(403);
  });
  it('系统管理员新增分类、操作证类型和实验室', async () => {
    const c = await env.admin.post('/api/admin/categories', { name: '质谱成像', description: '成像质谱类仪器' });
    expect(c.status).toBe(201);
    const t = await env.admin.post('/api/admin/cert-types', { code: 'MSI', name: '质谱成像操作证', maxLevel: 2, validityMonths: 24 });
    expect(t.status).toBe(201);
    const chenId = await env.userId('lab_chen');
    const l = await env.admin.post('/api/admin/labs', { name: '质谱成像室', building: '分析测试中心楼', room: 'A310', deptId: 1, managerId: chenId });
    expect(l.status).toBe(201);
    const meta = await env.admin.get('/api/meta');
    expect(meta.body.labs.some((x: any) => x.name === '质谱成像室')).toBe(true);
  });
  it('实验室负责人必须是设备管理员（数据库触发器拦截）', async () => {
    const r = await env.admin.post('/api/admin/labs', { name: '学生负责的实验室', building: '某楼', room: 'X1', deptId: 1, managerId: await env.userId('24310102') });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('设备管理员');
  });
  it('已有设备要求 3 级时，不能把电镜证最高等级降到 2', async () => {
    const meta = await env.admin.get('/api/meta');
    const em = meta.body.certTypes.find((c: any) => c.code === 'EM');
    const r = await env.admin.put(`/api/admin/cert-types/${em.cert_type_id}`, { code: 'EM', name: em.name, maxLevel: 2, validityMonths: 24 });
    expect(r.status).toBe(409);
  });
  it('重复的分类名称由唯一约束拦下（409）', async () => {
    expect((await env.admin.post('/api/admin/categories', { name: '电子显微镜' })).status).toBe(409);
  });
});

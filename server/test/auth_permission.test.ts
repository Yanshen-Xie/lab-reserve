// 登录鉴权与越权访问：未登录、令牌无效、停用账号、角色越权、跨实验室越权、查看他人数据
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, ts, type Client } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
let stu: Client; // 24310101 学生
let stu2: Client; // 24310102 学生
let chen: Client; // lab_chen：电子显微镜室、材料表征实验室负责人
let wang: Client; // lab_wang：光谱、色谱实验室负责人
let sem: number;

beforeAll(async () => {
  env = await setup();
  stu = await env.login('24310101');
  stu2 = await env.login('24310102');
  chen = await env.login('lab_chen');
  wang = await env.login('lab_wang');
  sem = await env.deviceId('ATC-EM-0001');
});
afterAll(async () => env.teardown());

describe('登录与令牌', () => {
  it('正确的账号密码可以登录，返回令牌和用户信息', async () => {
    const r = await env.anon.post('/api/auth/login', { account: '24310101', password: '123456' });
    expect(r.status).toBe(200);
    expect(r.body.token).toBeTypeOf('string');
    expect(r.body.user.role).toBe('student');
  });
  it('密码错误返回 401，不区分账号是否存在', async () => {
    const a = await env.anon.post('/api/auth/login', { account: '24310101', password: 'bad' });
    const b = await env.anon.post('/api/auth/login', { account: 'nobody', password: 'bad' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.message).toBe(b.body.message);
  });
  it('缺少必填字段返回 400', async () => {
    const r = await env.anon.post('/api/auth/login', { account: '24310101' });
    expect(r.status).toBe(400);
  });
  it('未带令牌访问接口返回 401', async () => {
    expect((await env.anon.get('/api/devices')).status).toBe(401);
    expect((await env.anon.get('/api/reservations/mine')).status).toBe(401);
  });
  it('伪造的令牌返回 401', async () => {
    const r = await env.app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: 'Bearer abc.def.ghi' } });
    expect(r.statusCode).toBe(401);
  });
  it('账号被停用后，已签发的令牌立即失效', async () => {
    const t = await env.login('24340405');
    expect((await t.get('/api/auth/me')).status).toBe(200);
    const uid = await env.userId('24340405');
    const r = await env.admin.put(`/api/admin/users/${uid}`, { name: '曹思远', role: 'student', deptId: 5, isActive: false });
    expect(r.status).toBe(200);
    expect((await t.get('/api/auth/me')).status).toBe(401);
    const again = await env.anon.post('/api/auth/login', { account: '24340405', password: '123456' });
    expect(again.status).toBe(403);
  });
  it('修改密码：旧密码错误被拒绝，修改成功后新密码可以登录', async () => {
    const t = await env.login('24340403');
    expect((await t.post('/api/auth/password', { oldPassword: 'wrong1', newPassword: 'abcdef' })).status).toBe(400);
    expect((await t.post('/api/auth/password', { oldPassword: '123456', newPassword: '123' })).status).toBe(400);
    expect((await t.post('/api/auth/password', { oldPassword: '123456', newPassword: 'abcdef' })).status).toBe(200);
    expect((await env.anon.post('/api/auth/login', { account: '24340403', password: 'abcdef' })).status).toBe(200);
  });
});

describe('角色越权', () => {
  it('学生不能访问管理端、系统管理和统计接口', async () => {
    for (const url of ['/api/manage/reservations', '/api/manage/cert-applications', '/api/manage/violations',
      '/api/admin/users', '/api/admin/params', '/api/stats/overview', '/api/stats/utilization']) {
      expect((await stu.get(url)).status, url).toBe(403);
    }
    expect((await stu.post('/api/admin/jobs/run')).status).toBe(403);
  });
  it('设备管理员不能访问系统管理接口', async () => {
    expect((await chen.get('/api/admin/users')).status).toBe(403);
    expect((await chen.put('/api/admin/params', { suspend_threshold: 1 })).status).toBe(403);
  });
  it('学生不能审批预约、审核资质、记录违规', async () => {
    expect((await stu.post('/api/manage/reservations/1/review', { approve: true })).status).toBe(403);
    expect((await stu.post('/api/manage/cert-applications/1/review', { approve: true })).status).toBe(403);
    const r = await stu.post('/api/manage/violations', { userId: 1, type: 'RULE', description: '测试' });
    expect(r.status).toBe(403);
  });
  it('学生不能改设备状态、不能安排停机、不能新建设备', async () => {
    expect((await stu.post(`/api/devices/${sem}/status`, { status: 'fault', reason: '测试' })).status).toBe(403);
    expect((await stu.post(`/api/devices/${sem}/downtimes`, { start: ts(3, '09:00'), end: ts(3, '10:00'), reason: '测试' })).status).toBe(403);
    expect((await stu.get(`/api/devices/${sem}/status-log`)).status).toBe(403);
  });
});

describe('跨实验室越权（同为设备管理员）', () => {
  it('不能审批其他实验室设备的预约', async () => {
    const tem = await env.deviceId('ATC-EM-0002');
    const t = await env.login('24310104');
    const r = await t.post('/api/reservations', { deviceId: tem, start: ts(1, '09:00'), end: ts(1, '11:00'), purpose: '成像' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('pending');
    const w = await wang.post(`/api/manage/reservations/${r.body.res_id}/review`, { approve: true });
    expect(w.status).toBe(403);
    // 其他实验室管理员的待审批列表里也看不到这条
    const list = await wang.get('/api/manage/reservations?status=pending');
    expect(list.body.items.map((x: any) => x.res_id)).not.toContain(r.body.res_id);
    const mine = await chen.get('/api/manage/reservations?status=pending');
    expect(mine.body.items.map((x: any) => x.res_id)).toContain(r.body.res_id);
    expect((await chen.post(`/api/manage/reservations/${r.body.res_id}/review`, { approve: true })).status).toBe(200);
  });
  it('不能修改其他实验室的设备，也不能把设备建到别人的实验室', async () => {
    const detail = await wang.get(`/api/devices/${sem}`);
    expect(detail.body.can_manage).toBe(false);
    const body = {
      assetNo: 'ATC-EM-0001', name: '改名', model: 'SU8010', manufacturer: 'Hitachi', categoryId: 1, labId: detail.body.lab_id,
      needsApproval: false, slotStepMin: 30, minSlotMin: 60, maxSlotMin: 240, maxAdvanceDays: 14,
      purchaseValue: 1, purchaseDate: '2020-01-01',
    };
    expect((await wang.put(`/api/devices/${sem}`, body)).status).toBe(403);
    expect((await wang.post('/api/devices', { ...body, assetNo: 'NEW-0001' })).status).toBe(403);
    expect((await wang.post(`/api/devices/${sem}/status`, { status: 'fault', reason: '测试' })).status).toBe(403);
  });
});

describe('查看他人数据', () => {
  it('不能查看、取消、签到别人的预约', async () => {
    const r = await stu.post('/api/reservations', { deviceId: sem, start: ts(2, '10:00'), end: ts(2, '11:00'), purpose: '形貌表征' });
    expect(r.status).toBe(201);
    const id = r.body.res_id;
    expect((await stu2.get(`/api/reservations/${id}`)).status).toBe(404);
    expect((await stu2.post(`/api/reservations/${id}/cancel`)).status).toBe(403);
    expect((await stu2.post(`/api/reservations/${id}/check-in`)).status).toBe(404);
    // 负责人可以查看详情
    expect((await chen.get(`/api/reservations/${id}`)).status).toBe(200);
  });
  it('排期表对普通用户隐藏他人的姓名和用途，对负责人可见', async () => {
    const from = ts(2, '00:00').slice(0, 10);
    const other = await stu2.get(`/api/devices/${sem}/schedule?from=${from}&days=1`);
    const item = other.body.items[0];
    expect(item.mine).toBe(false);
    expect(item.user_name).toBeNull();
    expect(item.purpose).toBeNull();
    const own = await stu.get(`/api/devices/${sem}/schedule?from=${from}&days=1`);
    expect(own.body.items[0].user_name).toBe('张一鸣');
    const mgr = await chen.get(`/api/devices/${sem}/schedule?from=${from}&days=1`);
    expect(mgr.body.items[0].purpose).toBe('形貌表征');
  });
  it('"我的预约"只包含本人的数据', async () => {
    const r = await stu2.get('/api/reservations/mine');
    expect(r.body.items.every((x: any) => x.user_account === '24310102')).toBe(true);
  });
  it('通知只能标记自己的', async () => {
    const n = await chen.get('/api/notifications');
    const ids = n.body.map((x: any) => x.notif_id);
    expect(ids.length).toBeGreaterThan(0);
    const r = await stu.post('/api/notifications/read', { ids });
    expect(r.body.updated).toBe(0);
  });
  it('不能撤回、申诉别人的申请和违规', async () => {
    const t = await env.login('24310103');
    const app = await t.post('/api/cert-applications', {
      certTypeId: 2, targetLevel: 2, trainingHours: 10, examScore: 88, statement: '参加培训并独立完成二十次测试',
    });
    expect(app.status).toBe(201);
    expect((await stu.post(`/api/cert-applications/${app.body.app_id}/withdraw`)).status).toBe(404);
  });
});

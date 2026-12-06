// 异常输入：参数类型、格式、长度、范围、业务前置校验，以及注入、通配符等特殊字符
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, ts, type Client } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
let stu: Client;
let chen: Client;
let sem: number;
let chenLab: number;

beforeAll(async () => {
  env = await setup();
  stu = await env.login('24310101');
  chen = await env.login('lab_chen');
  sem = await env.deviceId('ATC-EM-0001');
  chenLab = (await chen.get('/api/auth/me')).body.managedLabs[0].lab_id;
});
afterAll(async () => env.teardown());

describe('参数校验', () => {
  it('路径参数不是正整数时返回 400', async () => {
    expect((await stu.get('/api/devices/abc')).status).toBe(400);
    expect((await stu.get('/api/devices/-1')).status).toBe(400);
    expect((await stu.get('/api/reservations/1.5')).status).toBe(400);
  });
  it('不存在的对象返回 404', async () => {
    expect((await stu.get('/api/devices/99999')).status).toBe(404);
    expect((await stu.get('/api/reservations/99999')).status).toBe(404);
  });
  it('预约缺少字段、时间格式错误、用途过长时返回 400 并指出字段', async () => {
    const a = await stu.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), purpose: '缺结束时间' });
    expect(a.status).toBe(400);
    expect(a.body.message).toContain('end');
    const b = await stu.post('/api/reservations', { deviceId: sem, start: '明天十点', end: ts(1, '11:00'), purpose: 'x' });
    expect(b.status).toBe(400);
    const c = await stu.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '11:00'), purpose: '长'.repeat(201) });
    expect(c.status).toBe(400);
    expect(c.body.message).toContain('200');
    const d = await stu.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '11:00'), purpose: '   ' });
    expect(d.status).toBe(400);
  });
  it('业务规则校验由存储过程给出具体原因', async () => {
    const cases: [string, string, string][] = [
      ['10:00', '10:30', '时长'],
      ['10:15', '11:15', '对齐'],
      ['21:00', '23:00', '开放时间'],
      ['11:00', '10:00', '晚于开始'],
    ];
    for (const [s, e, msg] of cases) {
      const r = await stu.post('/api/reservations', { deviceId: sem, start: ts(1, s), end: ts(1, e), purpose: '测试' });
      expect(r.status, `${s}-${e}`).toBe(400);
      expect(r.body.message).toContain(msg);
    }
  });
  it('资质不足返回 403 并列出缺少的证书', async () => {
    const t = await env.login('24330305');
    const r = await t.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '11:00'), purpose: '测试' });
    expect(r.status).toBe(403);
    expect(r.body.message).toContain('电子显微镜操作证');
  });
  it('设备表单的组合校验', async () => {
    const base = {
      assetNo: 'NEW-0001', name: '新设备', model: 'M1', manufacturer: 'F', categoryId: 1, labId: chenLab,
      needsApproval: false, slotStepMin: 30, minSlotMin: 60, maxSlotMin: 240, maxAdvanceDays: 14,
      purchaseValue: 1000, purchaseDate: '2024-01-01',
    };
    const r1 = await chen.post('/api/devices', { ...base, minSlotMin: 300, maxSlotMin: 240 });
    expect(r1.status).toBe(400);
    expect(r1.body.message).toContain('最短时长');
    const r2 = await chen.post('/api/devices', { ...base, minSlotMin: 45 });
    expect(r2.status).toBe(400);
    expect(r2.body.message).toContain('整数倍');
    const r3 = await chen.post('/api/devices', { ...base, slotStepMin: 20 });
    expect(r3.status).toBe(400);
    const r4 = await chen.post('/api/devices', { ...base, openHours: [{ weekday: 1, openTime: '18:00', closeTime: '08:00' }] });
    expect(r4.status).toBe(400);
    const r5 = await chen.post('/api/devices', { ...base, params: [{ name: 'a', value: '1' }, { name: 'a', value: '2' }] });
    expect(r5.status).toBe(400);
    expect(r5.body.message).toContain('参数名不能重复');
    const r6 = await chen.post('/api/devices', { ...base, requirements: [{ certTypeId: 1, minLevel: 3 }] });
    expect(r6.status).toBe(400);
    expect(r6.body.message).toContain('最高等级');
  });
  it('资产编号重复由唯一约束拦下，返回 409', async () => {
    const r = await chen.post('/api/devices', {
      assetNo: 'ATC-EM-0001', name: '重复编号', model: 'M', manufacturer: 'F', categoryId: 1, labId: chenLab, needsApproval: false,
      slotStepMin: 30, minSlotMin: 60, maxSlotMin: 240, maxAdvanceDays: 14, purchaseValue: 1, purchaseDate: '2024-01-01',
    });
    expect(r.status).toBe(409);
  });
  it('资质申请：说明过短、成绩越界', async () => {
    const t = await env.login('24310103');
    const a = await t.post('/api/cert-applications', { certTypeId: 2, targetLevel: 2, trainingHours: 10, examScore: 88, statement: '短' });
    expect(a.status).toBe(400);
    const b = await t.post('/api/cert-applications', { certTypeId: 2, targetLevel: 2, trainingHours: 10, examScore: 120, statement: '参加培训并独立完成二十次测试' });
    expect(b.status).toBe(400);
  });
});

describe('特殊字符', () => {
  it('搜索关键字里的 SQL 片段按普通文本处理', async () => {
    const r = await stu.get(`/api/devices?q=${encodeURIComponent("' OR 1=1 --")}`);
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(0);
  });
  it('百分号和下划线按字面匹配，不会变成通配符', async () => {
    const all = await stu.get('/api/devices');
    const pct = await stu.get(`/api/devices?q=${encodeURIComponent('%')}`);
    const und = await stu.get(`/api/devices?q=${encodeURIComponent('_')}`);
    expect(all.body.length).toBeGreaterThan(10);
    expect(pct.body).toHaveLength(0);
    expect(und.body).toHaveLength(0);
  });
  it('关键字按名称、型号、资产号模糊匹配', async () => {
    expect((await stu.get(`/api/devices?q=${encodeURIComponent('电子显微镜')}`)).body.length).toBe(3);
    expect((await stu.get('/api/devices?q=SU8010')).body[0].asset_no).toBe('ATC-EM-0001');
    expect((await stu.get('/api/devices?q=xrd')).body.length).toBe(2);
  });
  it('用途里的引号、尖括号原样保存，不影响查询', async () => {
    const purpose = `测试 "引号" 'quote' <script>alert(1)</script>`;
    const r = await stu.post('/api/reservations', { deviceId: sem, start: ts(3, '10:00'), end: ts(3, '11:00'), purpose });
    expect(r.status).toBe(201);
    expect(r.body.purpose).toBe(purpose);
  });
});

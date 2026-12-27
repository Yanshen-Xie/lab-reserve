// 端到端业务流程：通过 HTTP 接口走完预约 → 冲突 → 候补 → 取消顺延 → 确认 → 签到 → 签退，
// 以及审批、违规申诉、资质审核、设备故障、统计。用拨钟接口推进时间。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, ts, type Client } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
let u1: Client; // 24310101
let u2: Client; // 24310102
let chen: Client;
let sem: number;

beforeAll(async () => {
  env = await setup();
  u1 = await env.login('24310101');
  u2 = await env.login('24310102');
  chen = await env.login('lab_chen');
  sem = await env.deviceId('ATC-EM-0001');
});
afterAll(async () => env.teardown());

describe('预约、冲突、候补与顺延', () => {
  let r1: number;
  let offerId: number;

  it('推荐只读、校验时长和设备，返回本人可用的对齐时段', async () => {
    const path = `/api/devices/${sem}/recommendations`;
    expect((await env.anon.get(path + '?minutes=60')).status).toBe(401);
    expect((await u1.get(path + '?minutes=61')).status).toBe(400);
    expect((await u1.get('/api/devices/999999/recommendations?minutes=60')).status).toBe(404);
    const slots = await u1.get(path + '?minutes=120');
    expect(slots.status).toBe(200);
    expect(slots.body).toHaveLength(3);
    expect(Date.parse(slots.body[0].start_at)).toBe(Date.parse(ts(0, '08:30')));
    expect(Date.parse(slots.body[0].end_at)).toBe(Date.parse(ts(0, '10:30')));
    expect(slots.body[0].lost_minutes).toBe(0);
    expect((await u1.get('/api/reservations/mine')).body.items).toHaveLength(0);
  });

  it('张一鸣预约周二 10–12 点，自动确认', async () => {
    const r = await u1.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '12:00'), purpose: '纳米线形貌' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('approved');
    r1 = r.body.res_id;
  });
  it('刘思琪预约重叠时段得到 409，转而加入候补，排第 1 位', async () => {
    const r = await u2.post('/api/reservations', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '12:00'), purpose: '薄膜截面' });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain('候补');
    const w = await u2.post('/api/waitlist', { deviceId: sem, start: ts(1, '10:00'), end: ts(1, '12:00'), purpose: '薄膜截面' });
    expect(w.status).toBe(201);
    expect(w.body.position).toBe(1);
  });
  it('排期表显示该时段有 1 人候补', async () => {
    const s = await u1.get(`/api/devices/${sem}/schedule?from=${ts(1, '00:00').slice(0, 10)}&days=1`);
    expect(s.body.items[0].waiting).toBe(1);
  });
  it('张一鸣取消后，刘思琪收到名额通知，预约状态为候补待确认', async () => {
    await env.setClock(0, '09:00');
    expect((await u1.post(`/api/reservations/${r1}/cancel`)).status).toBe(200);
    const mine = await u2.get('/api/waitlist/mine');
    expect(mine.body[0].status).toBe('offered');
    offerId = mine.body[0].offered_res_id;
    const notes = await u2.get('/api/notifications?unread=1');
    expect(notes.body.some((n: any) => n.kind === 'offer' && n.res_id === offerId)).toBe(true);
  });
  it('候补人看不到原预约人的身份，设备负责人仍可追溯顺延来源', async () => {
    const path = `/api/reservations/${offerId}`;
    expect((await u2.get(`/api/reservations/${r1}`)).status).toBe(404);
    expect((await u1.get(path)).status).toBe(404);
    const detail = await u2.get(path);
    expect(detail.status).toBe(200);
    expect(detail.body.logs[0]).toMatchObject({ to_status: 'offered', changed_by_name: null });
    expect(JSON.stringify(detail.body)).not.toMatch(/张一鸣|24310101|纳米线形貌/);
    const audit = await chen.get(path);
    expect(audit.body.logs[0]).toMatchObject({ to_status: 'offered', changed_by_name: '张一鸣' });
  });
  it('刘思琪确认名额，预约变为已确认', async () => {
    const r = await u2.post(`/api/reservations/${offerId}/accept-offer`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('approved');
    const detail = await u2.get(`/api/reservations/${offerId}`);
    expect(detail.body.logs.map((l: any) => l.changed_by_name)).toEqual([null, '刘思琪']);
  });
  it('开始前 15 分钟内签到、结束时签退，状态日志完整', async () => {
    await env.setClock(1, '09:40');
    expect((await u2.post(`/api/reservations/${offerId}/check-in`)).status).toBe(409);
    await env.setClock(1, '09:50');
    expect((await u2.post(`/api/reservations/${offerId}/check-in`)).status).toBe(200);
    await env.setClock(1, '12:00');
    const out = await u2.post(`/api/reservations/${offerId}/check-out`);
    expect(out.status).toBe(200);
    expect(out.body.violations).toHaveLength(0);
    const d = await u2.get(`/api/reservations/${offerId}`);
    expect(d.body.status).toBe('completed');
    expect(d.body.logs.map((l: any) => l.to_status)).toEqual(['offered', 'approved', 'in_use', 'completed']);
  });
});

describe('爽约、申诉与信用', () => {
  it('预约后不签到，定时任务判为爽约，信用分增加', async () => {
    await env.setClock(1, '12:00');
    const r = await u1.post('/api/reservations', { deviceId: sem, start: ts(1, '14:00'), end: ts(1, '15:00'), purpose: '补测' });
    await env.setClock(1, '14:20');
    const jobs = await env.admin.post('/api/admin/jobs/run');
    expect(jobs.body.no_show).toBe(1);
    const d = await u1.get(`/api/reservations/${r.body.res_id}`);
    expect(d.body.status).toBe('no_show');

    // 已完成和爽约两条记录均归属同一实验室，分别核对负责人、其他实验室和系统管理员。
    const other = await env.login('lab_wang');
    for (const key of ['heatmap', 'violations', 'top-users']) {
      const path = '/api/stats/' + key;
      const own = await chen.get(path);
      const global = await env.admin.get(path);
      const outside = await other.get(path);
      expect([own.status, global.status, outside.status]).toEqual([200, 200, 200]);
      expect(own.body).toEqual(global.body);
      expect((await u1.get(path)).status).toBe(403);
      if (key === 'violations') {
        expect(own.body.some((row: { n: number }) => row.n > 0)).toBe(true);
        expect(outside.body.every((row: { n: number }) => row.n === 0)).toBe(true);
      } else {
        expect(own.body.length).toBeGreaterThan(0);
        expect(outside.body).toEqual([]);
      }
    }
    const v = await u1.get('/api/violations/mine');
    expect(v.body.credit.recent_points).toBe(3);
    expect(v.body.credit.credit_state).toBe('warning');
  });
  it('提出申诉，负责人处理通过后分数清零', async () => {
    const v = await u1.get('/api/violations/mine');
    const vio = v.body.items[0];
    expect((await u1.post(`/api/violations/${vio.vio_id}/appeal`, { reason: '当天实验楼停电，无法签到' })).status).toBe(200);
    const list = await chen.get('/api/manage/violations?status=appealing');
    expect(list.body.items[0].vio_id).toBe(vio.vio_id);
    expect((await chen.post(`/api/manage/violations/${vio.vio_id}/handle`, { accept: true, comment: '核实属实' })).status).toBe(200);
    const after = await u1.get('/api/violations/mine');
    expect(after.body.credit.recent_points).toBe(0);
  });
});

describe('资质申请与审核', () => {
  it('黄子轩申请电镜证 2 级，审核通过后可以预约场发射电镜', async () => {
    const t = await env.login('24310103');
    const before = await t.post('/api/reservations', { deviceId: sem, start: ts(2, '10:00'), end: ts(2, '11:00'), purpose: '形貌' });
    expect(before.status).toBe(403);
    const a = await t.post('/api/cert-applications', {
      certTypeId: 2, targetLevel: 2, trainingHours: 16, examScore: 90, statement: '参加两期培训并在台式电镜上独立完成二十次测试',
    });
    expect(a.status).toBe(201);
    const pending = await chen.get('/api/manage/cert-applications?status=pending');
    expect(pending.body.items.some((x: any) => x.app_id === a.body.app_id && x.current_level === 1)).toBe(true);
    expect((await chen.post(`/api/manage/cert-applications/${a.body.app_id}/review`, { approve: true, comment: '合格' })).status).toBe(200);
    const certs = await t.get('/api/certs/mine');
    expect(certs.body.certs.find((c: any) => c.code === 'EM').level).toBe(2);
    const after = await t.post('/api/reservations', { deviceId: sem, start: ts(2, '10:00'), end: ts(2, '11:00'), purpose: '形貌' });
    expect(after.status).toBe(201);
  });
});

describe('设备故障与维护', () => {
  it('设备报故障后，未开始的预约被撤销并通知，设备列表显示故障', async () => {
    await env.setClock(1, '16:00');
    const r = await u2.post('/api/reservations', { deviceId: sem, start: ts(3, '10:00'), end: ts(3, '12:00'), purpose: '测试' });
    expect(r.status).toBe(201);
    const s = await chen.post(`/api/devices/${sem}/status`, { status: 'fault', reason: '真空度异常' });
    expect(s.status).toBe(200);
    expect(s.body.revoked).toBeGreaterThanOrEqual(1);
    const d = await u2.get(`/api/reservations/${r.body.res_id}`);
    expect(d.body.status).toBe('revoked');
    expect(d.body.cancel_reason).toContain('真空度异常');
    const list = await u2.get('/api/devices?status=fault');
    expect(list.body.map((x: any) => x.device_id)).toContain(sem);
    const log = await chen.get(`/api/devices/${sem}/status-log`);
    expect(log.body[0].to_status).toBe('fault');
    expect((await chen.post(`/api/devices/${sem}/status`, { status: 'available', reason: '修复完成' })).status).toBe(200);
  });
  it('管理员新建设备并配置参数、资质要求和开放时间，学生可以按资质筛选到', async () => {
    const r = await chen.post('/api/devices', {
      assetNo: 'MSE-DSC-0001', name: '差示扫描量热仪', model: 'DSC 214', manufacturer: 'NETZSCH', categoryId: 7,
      labId: (await chen.get(`/api/devices/${await env.deviceId('MSE-TA-0001')}`)).body.lab_id,
      needsApproval: false, slotStepMin: 30, minSlotMin: 30, maxSlotMin: 240, maxAdvanceDays: 14,
      purchaseValue: 380000, purchaseDate: '2024-03-01', description: '测玻璃化转变与熔融',
      params: [{ name: '温度范围', value: '-170–600', unit: '℃' }],
      requirements: [{ certTypeId: 1, minLevel: 1 }],
      openHours: [1, 2, 3, 4, 5].map((w) => ({ weekday: w, openTime: '08:00', closeTime: '20:00' })),
    });
    expect(r.status).toBe(201);
    const found = await u1.get(`/api/devices?q=${encodeURIComponent('量热')}&qualified=1`);
    expect(found.body.map((x: any) => x.device_id)).toContain(r.body.device_id);
    const detail = await u1.get(`/api/devices/${r.body.device_id}`);
    expect(detail.body.params[0].param_name).toBe('温度范围');
    expect(detail.body.openHours).toHaveLength(5);
  });
});

describe('统计报表', () => {
  it('概览与利用率接口返回数据', async () => {
    await env.admin.post('/api/admin/jobs/run');
    const o = await env.admin.get('/api/stats/overview');
    expect(o.status).toBe(200);
    expect(o.body.dev_available).toBeGreaterThan(10);
    const u = await chen.get('/api/stats/utilization');
    expect(u.status).toBe(200);
    // 设备管理员只看到自己负责的实验室的设备
    expect(u.body.every((x: any) => ['电子显微镜室', '材料表征实验室'].includes(x.lab_name))).toBe(true);
    const tr = await env.admin.get('/api/stats/trend?days=30');
    expect(tr.body).toHaveLength(30);
  });
});

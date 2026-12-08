import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { resetDb, setup, ts } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
const clients: pg.Client[] = [];

beforeAll(async () => { env = await setup(); });
beforeEach(async () => {
  resetDb();
  await env.setClock(0, '08:00');
});
afterEach(async () => {
  for (const c of clients.splice(0)) {
    await c.query('ROLLBACK');
    await c.end();
  }
});
afterAll(async () => { await env.teardown(); });

async function connect(at = ts(0, '08:00')) {
  const c = new pg.Client({ ...config.db, options: `-c app.fake_now=${at}`, statement_timeout: 8000 });
  await c.connect();
  clients.push(c);
  return c;
}
async function one(c: pg.Client, sql: string, params: unknown[] = []) {
  return (await c.query(sql, params)).rows[0];
}
async function book(c: pg.Client, u: number, d: number, day: number, from: string, to: string) {
  return (await one(c, 'SELECT sp_create_reservation($1,$2,$3,$4,$5) AS id', [u,d,ts(day,from),ts(day,to),'并发边界测试'])).id;
}
async function wait(c: pg.Client, u: number, d: number, day = 1) {
  return (await one(c, 'SELECT sp_join_waitlist($1,$2,$3,$4,$5) AS id', [u,d,ts(day,'10:00'),ts(day,'12:00'),'并发候补'])).id;
}
async function blocked(c: pg.Client, pid: number) {
  for (let i = 0; i < 150; i++) {
    const r = await one(c, 'SELECT wait_event_type,wait_event FROM pg_stat_activity WHERE pid=$1', [pid]);
    if (r?.wait_event_type === 'Lock' && r.wait_event === 'advisory') return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('并发连接没有进入预期锁等待');
}
const result = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code: string }) => e.code);

describe('跨业务事务一致性', () => {
  it('维护先取得事务锁时，等待中的预约重新检查设备状态', async () => {
    const a = await connect(), b = await connect();
    const d = await env.deviceId('ATC-EM-0001'), u = await env.userId('24310101'), m = await env.userId('lab_chen');
    await a.query('BEGIN');
    await a.query('SELECT fn_lock_schedule(true)');
    await a.query('SELECT fn_lock_device($1)', [d]);
    const pid = (await one(b, 'SELECT pg_backend_pid() AS pid')).pid;
    const pending = result(book(b,u,d,1,'10:00','12:00'));
    await blocked(a, pid);
    await a.query("SELECT sp_set_device_status($1,$2,'maintenance',$3)", [m,d,'并发维护']);
    await a.query('COMMIT');
    expect(await pending).toBe('LR409');
    expect((await pool.query("SELECT count(*)::int AS n FROM reservation WHERE device_id=$1 AND status IN ('pending','offered','approved','in_use')",[d])).rows[0].n).toBe(0);
  });

  it('预约先提交时，随后维护会撤销已创建预约', async () => {
    const a = await connect(), b = await connect();
    const d = await env.deviceId('ATC-EM-0001'), u = await env.userId('24310101'), m = await env.userId('lab_chen');
    await a.query('BEGIN');
    const r = await book(a,u,d,1,'10:00','12:00');
    const pid = (await one(b,'SELECT pg_backend_pid() AS pid')).pid;
    const pending = result(b.query("SELECT sp_set_device_status($1,$2,'maintenance',$3)",[m,d,'预约提交后维护']));
    await blocked(a,pid);
    await a.query('COMMIT');
    expect(await pending).toBe('ok');
    expect((await pool.query('SELECT status FROM reservation WHERE res_id=$1',[r])).rows[0].status).toBe('revoked');
  });

  it('候补尚未提交时，取消等待其提交并正确递补', async () => {
    const a = await connect(), b = await connect();
    const d = await env.deviceId('ATC-EM-0001'), u = await env.userId('24310101'), v = await env.userId('24310102');
    const r = await book(b,u,d,1,'10:00','12:00');
    await a.query('BEGIN');
    const w = await wait(a,v,d);
    const pid = (await one(b,'SELECT pg_backend_pid() AS pid')).pid;
    const pending = result(b.query('SELECT sp_cancel_reservation($1,$2)',[u,r]));
    await blocked(a,pid);
    await a.query('COMMIT');
    expect(await pending).toBe('ok');
    expect((await pool.query('SELECT w.status AS ws,r.status AS rs FROM waitlist_entry w JOIN reservation r USING(wait_id) WHERE wait_id=$1',[w])).rows[0]).toEqual({ ws:'offered', rs:'offered' });
  });

  it('两台设备同时释放候补时，同一用户仍只有五个生效预约', async () => {
    const a = await connect(), b = await connect();
    const d = await env.deviceId('ATC-EM-0001'), e = await env.deviceId('ATC-SPM-0001');
    const u = await env.userId('24310101'), v = await env.userId('24310102');
    for (let i=0;i<4;i++) await book(a,v,d,2,`${9+i}:00`,`${10+i}:00`);
    const r = await book(a,u,d,1,'10:00','12:00'), s = await book(a,u,e,1,'10:00','12:00');
    await wait(a,v,d); await wait(a,v,e);
    expect(await Promise.all([result(a.query('SELECT sp_cancel_reservation($1,$2)',[u,r])),result(b.query('SELECT sp_cancel_reservation($1,$2)',[u,s]))])).toEqual(['ok','ok']);
    expect((await pool.query("SELECT count(*)::int AS n FROM reservation WHERE user_id=$1 AND status IN ('pending','offered','approved')",[v])).rows[0].n).toBe(5);
    expect((await pool.query("SELECT count(*)::int AS n FROM waitlist_entry WHERE user_id=$1 AND status='offered'",[v])).rows[0].n).toBe(1);
    expect((await pool.query("SELECT count(*)::int AS n FROM waitlist_entry WHERE user_id=$1 AND status='waiting'",[v])).rows[0].n).toBe(1);
  });

  it('相邻时段同时签到时，实际使用状态至多一条', async () => {
    const a = await connect(), b = await connect();
    const d = await env.deviceId('ATC-EM-0003'), u = await env.userId('24310101'), v = await env.userId('24310102');
    const r = await book(a,u,d,1,'10:00','10:30'), s = await book(a,v,d,1,'10:30','11:00');
    for (const c of [a,b]) await c.query("SELECT set_config('app.fake_now',$1,false)",[ts(1,'10:15')]);
    const rs = await Promise.all([result(a.query('SELECT sp_check_in($1,$2)',[u,r])),result(b.query('SELECT sp_check_in($1,$2)',[v,s]))]);
    expect(rs.sort()).toEqual(['LR409','ok']);
    expect((await pool.query("SELECT count(*)::int AS n FROM reservation WHERE device_id=$1 AND status='in_use'",[d])).rows[0].n).toBe(1);
  });

  it('批准升级与吊销并发时，最终证书保持吊销状态', async () => {
    const a = await connect(), b = await connect();
    const u = await env.userId('24310103'), m = await env.userId('lab_chen');
    const ct = (await one(a,"SELECT cert_type_id AS id FROM cert_type WHERE code='EM'")).id;
    const ap = (await one(a,'SELECT sp_apply_cert($1,$2,2,10,90,$3) AS id',[u,ct,'完成培训与实操考核，申请升级'])).id;
    const rs = await Promise.all([result(a.query('SELECT sp_review_cert_app($1,$2,true)',[m,ap])),result(b.query('SELECT sp_revoke_cert($1,$2,$3,$4)',[m,u,ct,'并发吊销']))]);
    expect(rs[1]).toBe('ok');
    expect(['ok','LR409']).toContain(rs[0]);
    expect((await pool.query('SELECT status FROM user_cert WHERE user_id=$1 AND cert_type_id=$2',[u,ct])).rows[0].status).toBe('revoked');
  });

  it('管理员通过设备接口提高等级时，旧预约和候补同步结束且不记违规', async () => {
    const u = await env.login('24310101'), v = await env.login('24310102'), m = await env.login('lab_chen');
    const d = await env.deviceId('ATC-EM-0001');
    const r = await u.post('/api/reservations',{deviceId:d,start:ts(1,'10:00'),end:ts(1,'12:00'),purpose:'规则变更前预约'});
    expect(r.status).toBe(201);
    const w = await v.post('/api/waitlist',{deviceId:d,start:ts(1,'10:00'),end:ts(1,'12:00'),purpose:'规则变更前候补'});
    expect(w.status).toBe(201);
    const x = (await m.get(`/api/devices/${d}`)).body;
    const body = {
      assetNo:x.asset_no,name:x.name,model:x.model,manufacturer:x.manufacturer,categoryId:x.category_id,labId:x.lab_id,
      needsApproval:x.needs_approval,slotStepMin:x.slot_step_min,minSlotMin:x.min_slot_min,maxSlotMin:x.max_slot_min,
      maxAdvanceDays:x.max_advance_days,purchaseValue:Number(x.purchase_value),purchaseDate:x.purchase_date.slice(0,10),description:x.description,
      params:x.params.map((p:any)=>({name:p.param_name,value:p.param_value,unit:p.unit})),
      requirements:x.requirements.map((c:any)=>({certTypeId:c.cert_type_id,minLevel:c.code==='EM'?3:c.min_level})),
      openHours:x.openHours.map((h:any)=>({weekday:h.weekday,openTime:h.open_time,closeTime:h.close_time})),
    };
    expect((await m.put(`/api/devices/${d}`,body)).status).toBe(200);
    expect((await u.get(`/api/reservations/${r.body.res_id}`)).body.status).toBe('revoked');
    expect((await v.get('/api/waitlist/mine')).body.find((x:any)=>x.wait_id===w.body.wait_id).status).toBe('expired');
    expect((await pool.query('SELECT count(*)::int AS n FROM violation WHERE res_id=$1',[r.body.res_id])).rows[0].n).toBe(0);
    await env.setClock(1,'09:50');
    expect((await u.post(`/api/reservations/${r.body.res_id}/check-in`)).status).toBe(409);
  });
});

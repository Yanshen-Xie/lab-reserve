import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { config } from '../src/config.js';
import { resetDb, setup, ts } from './helpers.js';

let env: Awaited<ReturnType<typeof setup>>;
let owner: pg.Client;
const root = resolve(import.meta.dirname,'../..');
beforeAll(async () => { env = await setup(); });
beforeEach(async () => {
  resetDb();
  owner = new pg.Client({ ...config.db, user:process.env.PGUSER, password:process.env.PGPASSWORD,
    options:`-c app.fake_now=${ts(0,'08:00')}` });
  await owner.connect();
});
afterEach(async () => { await owner.end(); });
afterAll(async () => { resetDb(); await env.teardown(); });

function migrate() {
  return execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-f','database/migrations/20261208_booking_consistency.sql'],
    { cwd:root,env:process.env,encoding:'utf8',stdio:'pipe' });
}
async function scalar(sql:string,params:unknown[] = []) {
  return (await owner.query(sql,params)).rows[0];
}

describe('保留数据的数据库升级', () => {
  it('修复旧候补与申请记录，重复升级保持已有数据和日志', async () => {
    const a=await env.userId('24310101'), b=await env.userId('24310102'), c=await env.userId('24310103');
    const m=await env.userId('lab_chen'), d=await env.deviceId('ATC-EM-0001');
    const ct=(await scalar("SELECT cert_type_id AS id FROM cert_type WHERE code='EM'")).id;
    const r=(await scalar('SELECT sp_create_reservation($1,$2,$3,$4,$5) AS id',[a,d,ts(1,'10:00'),ts(1,'12:00'),'升级前预约'])).id;
    const w=(await scalar('SELECT sp_join_waitlist($1,$2,$3,$4,$5) AS id',[b,d,ts(1,'10:00'),ts(1,'12:00'),'升级前候补'])).id;
    await owner.query('SELECT sp_cancel_reservation($1,$2)',[a,r]);
    await owner.query('SELECT sp_revoke_cert($1,$2,$3,$4)',[m,b,ct,'旧版本吊销记录']);
    // 用所有者构造旧版本曾产生的悬挂状态，升级应关闭它并保留预约记录。
    await owner.query("UPDATE waitlist_entry SET status='offered',closed_at=NULL WHERE wait_id=$1",[w]);
    const ap=(await scalar('SELECT sp_apply_cert($1,$2,2,10,90,$3) AS id',[c,ct,'旧版本待审批升级申请及培训记录'])).id;
    await owner.query("UPDATE user_cert SET status='revoked' WHERE user_id=$1 AND cert_type_id=$2",[c,ct]);
    const before=await scalar('SELECT (SELECT count(*)::int FROM reservation) AS reservations,(SELECT count(*)::int FROM app_user) AS users');
    migrate();
    expect((await scalar('SELECT status,closed_at IS NOT NULL AS closed FROM waitlist_entry WHERE wait_id=$1',[w]))).toEqual({status:'cancelled',closed:true});
    expect((await scalar('SELECT status FROM cert_application WHERE app_id=$1',[ap])).status).toBe('withdrawn');
    expect(await scalar('SELECT (SELECT count(*)::int FROM reservation) AS reservations,(SELECT count(*)::int FROM app_user) AS users')).toEqual(before);
    const logs=(await scalar('SELECT count(*)::int AS n FROM reservation_log')).n;
    migrate();
    expect((await scalar('SELECT count(*)::int AS n FROM reservation_log')).n).toBe(logs);
  });

  it('同设备存在多条使用中记录时拒绝升级并保留原记录', async () => {
    const a=await env.userId('24310101'), b=await env.userId('24310102'), d=await env.deviceId('ATC-EM-0001');
    const ids=[];
    for (const [u,from,to] of [[a,'10:00','11:00'],[b,'11:00','12:00']] as const) {
      ids.push((await scalar('SELECT sp_create_reservation($1,$2,$3,$4,$5) AS id',[u,d,ts(1,from),ts(1,to),'升级冲突记录'])).id);
    }
    await owner.query('DROP INDEX uq_reservation_device_in_use');
    await owner.query("UPDATE reservation SET status='in_use',check_in_at=fn_now() WHERE res_id=ANY($1::bigint[])",[ids]);
    let error='';
    try { migrate(); } catch(e) {
      error=String((e as { stderr?:unknown }).stderr ?? '');
    }
    expect(error).toContain('多条使用中记录');
    expect((await scalar("SELECT count(*)::int AS n FROM reservation WHERE device_id=$1 AND status='in_use'",[d])).n).toBe(2);
    expect((await scalar("SELECT to_regclass('uq_reservation_device_in_use') AS name")).name).toBeNull();
  });
});

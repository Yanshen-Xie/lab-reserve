if(process.env.PGDATABASE!=='labreserve_sessions') throw new Error('请使用独立实验库 labreserve_sessions')
const {Client}=require('../../server/node_modules/pg')
const fs=require('fs'),assert=require('node:assert/strict')
const cs=[new Client(),new Client(),new Client()]
const [a,b,o]=cs, q=async(c,s,args)=>(await c.query(s,args)).rows
const single=async(c,s,args)=>Object.values((await q(c,s,args))[0])[0]
const book=(c,user,slot)=>single(c,"SELECT t.book($1,'ATC-EM-0001',0,$2,$3)",[user,slot+':00',(slot+1)+':00'])
const first='24310101',second='24310102'
const read=c=>single(c,'SELECT count(*)::int FROM reservation')
const begin=async(c,l='READ COMMITTED')=>{await q(c,'BEGIN ISOLATION LEVEL '+l);await q(c,"SELECT t.at(0,'08:00')")}
const stats=async c=>(await q(c,"SELECT (SELECT count(*) FROM reservation WHERE status='approved') AS approved,(SELECT count(*) FROM reservation WHERE status='offered') AS offered,(SELECT count(*) FROM reservation WHERE status='cancelled') AS cancelled,(SELECT count(*) FROM waitlist_entry WHERE status='waiting') AS waiting,(SELECT count(*) FROM reservation_log) AS logs,(SELECT count(*) FROM notification) AS notes"))[0]
const res={}
async function main(){
 for(let c of cs){await c.connect();await q(c,"SET statement_timeout='10s'")}
 res.mvcc=[]
 let slot=10
 for(let l of ['READ COMMITTED','REPEATABLE READ']){
  await begin(b,l)
  let t=[await read(b)]
  await begin(a);await book(a,first,slot++)
  t.push(await read(b));await q(a,'COMMIT')
  t.push(await read(b));await q(b,'COMMIT');t.push(await read(b))
  res.mvcc.push([l,...t])
 }
 res.wait=[]
 for(let action of ['COMMIT','ROLLBACK']){
  await begin(a);await begin(b)
  let before=await read(o)
  await book(a,first,slot)
  let pending=book(b,second,slot).then(()=> 'OK',err=>err.code)
  let row
  for(let i=0;i<80&&!row;i++){
    row=(await q(o,"SELECT l.locktype,l.mode,l.classid,l.objid,l.granted, $1::int=ANY(pg_blocking_pids(l.pid)) AS blocked_by_a FROM pg_locks l WHERE NOT l.granted AND l.pid=$2",[a.processID,b.processID]))[0]
    if(!row)await new Promise(r=>setTimeout(r,15))
  }
  await q(a,action);let result=await pending; await q(b,result==='OK'?'COMMIT':'ROLLBACK')
  res.wait.push({slot,action,row,result,before,after:await read(o)})
  assert(row?.blocked_by_a);assert.equal(result,action==='COMMIT'?'LR409':'OK')
  slot++
 }
 await begin(a)
 let id=await book(a,first,14)
 await single(a,"SELECT sp_join_waitlist(t.uid('24310102'),t.dev('ATC-EM-0001'),t.ts(0,'14:00'),t.ts(0,'15:00'),'测试用途')")
 await q(a,'COMMIT')
 res.tx=[await stats(o)]
 await begin(a);await q(a,'SAVEPOINT before_cancel')
 const cancel=()=>q(a,"SELECT sp_cancel_reservation(t.uid('24310101'),$1,'测试撤销')",[id])
 await cancel();res.tx.push(await stats(a),await stats(o))
 await q(a,'ROLLBACK TO before_cancel');res.tx.push(await stats(a));assert.deepEqual(res.tx[0],res.tx[3])
 await cancel();await q(a,'COMMIT');res.tx.push(await stats(o))
 assert.deepEqual(res.tx[1],res.tx[4])
 await q(a,"DROP SCHEMA t CASCADE")
 res.catalog=await q(a,"SELECT relkind,count(*)::int AS n FROM pg_class WHERE relnamespace='public'::regnamespace GROUP BY 1 ORDER BY 1")
 res.cons=await q(a,"SELECT contype,count(*)::int AS n FROM pg_constraint WHERE connamespace='public'::regnamespace GROUP BY 1 ORDER BY 1")
 res.indexes=await q(a,"SELECT amname,count(*)::int AS n,count(*) FILTER (WHERE indpred IS NOT NULL)::int AS partial,count(*) FILTER (WHERE indexprs IS NOT NULL)::int AS expr FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am m ON c.relam=m.oid WHERE c.relnamespace='public'::regnamespace GROUP BY 1 ORDER BY 1")
 res.triggers=await single(a,"SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal")
 res.fn=await q(a,"SELECT p.prokind, count(*) AS n,count(*) FILTER (WHERE p.prosecdef) AS definer FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND NOT EXISTS(SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') GROUP BY 1")
 console.log(JSON.stringify(res))
 fs.writeFileSync('数据库机制.json',JSON.stringify(res,null,2))
}
main().catch(x=>{console.error(x);process.exitCode=1}).finally(()=>Promise.all(cs.map(c=>c.end())))

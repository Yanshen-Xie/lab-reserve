if(process.env.PGDATABASE!=='labreserve_perf') throw new Error('请使用独立实验库 labreserve_perf')
const {Client}=require('../../server/node_modules/pg')
const fs=require('fs');
const c=new Client()
async function main(){
 await c.connect()
 await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
 await c.query("SET LOCAL TIME ZONE 'Asia/Shanghai'")
 await c.query("SET LOCAL statement_timeout='30s'")
 const q=async sql=>(await c.query(sql)).rows
 const base=await q("select count(*) n,min(lower(period)) lo,max(lower(period)) hi from reservation")
 const ids=await q("select user_id,count(*)::int n from reservation group by user_id order by n,user_id")
 const sets=[]
 function add(f,v,a,b){sets.push({f,v,sql:[a,b||a],block:!b})}
 for(let v of [1,3,7,14,30,90,365,730]) add('A',v,"SELECT res_id,lower(period),status FROM reservation WHERE device_id=2 AND period && tstzrange('2024-12-08 00:00+08',timestamptz '2024-12-08 00:00+08'+interval '"+v+" days') AND status IN ('pending','offered','approved','in_use','completed')")
 for(let v of [1,5,10,20,50,100,200,500]) add('B',v,"SELECT res_id,device_id,lower(period) AS started,status FROM reservation WHERE user_id=1262 ORDER BY lower(period) DESC,res_id LIMIT "+v)
 for(let v of [0,1,2,3,5,7,10,14]){
 let a="SELECT res_id FROM reservation WHERE status='approved' AND ", b="(timestamptz '2026-12-08 08:00+08'+interval '"+v+" days')"
 add('C',v,a+"lower(period)<"+b+"-interval '15 min'",a+"lower(period)+interval '15 min'<"+b)
 }
 for(let v of [1,2,4,8,16,32,64,128])add('D',v,"SELECT device_id,count(*) FROM reservation WHERE device_id<="+v+" AND period && tstzrange('2026-10-01 00:00+08','2026-11-01 00:00+08') GROUP BY device_id")
 for(let v of [1,3,7,14,30,90,180,365]){
 let end="date '2026-12-01'",start="("+end+"-"+v+")"
 add('E',v,"SELECT device_id,sum(used_min)::bigint mins,sum(n_completed)::bigint n FROM mv_device_daily_usage WHERE usage_date>="+start+" AND usage_date<"+end+" GROUP BY device_id HAVING sum(n_completed)>0","SELECT device_id,sum(extract(epoch FROM check_out_at-check_in_at)/60)::bigint mins,count(*) n FROM reservation WHERE status='completed' AND lower(period)>="+start+"::timestamptz AND lower(period)<"+end+"::timestamptz GROUP BY device_id")
 }
 for(let v of [0,10,25,50,75,90,99,100]){
 let uid=ids[Math.floor((ids.length-1)*v/100)].user_id
 add('F',v,"SELECT device_id,status,count(*) FROM reservation WHERE user_id="+uid+" GROUP BY device_id,status")
 }
 const mode=async (off)=>{for(let name of ['indexscan','bitmapscan','indexonlyscan'])await c.query('SET LOCAL enable_'+name+'='+(off?'off':'on'))}
 let out=[]
 for(let [j,t] of sets.entries()){
 let a=[[],[]];let results=[]
 for(let i=0;i<2;i++){
    await mode(t.block&&i===1)
    results.push((await q(t.sql[i])).map(o=>JSON.stringify(o)).sort())
 }
 t.same=JSON.stringify(results[0])===JSON.stringify(results[1]);t.rows=results.map(x=>x.length)
 for(let rr=0;rr<7;rr++){
    for(let i of ((rr+j)%2?[1,0]:[0,1])){
        await mode(t.block&&i===1)
        let z=(await q("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+t.sql[i]))[0]['QUERY PLAN'][0]
        a[i].push(z)
    }
 }
 t.tests=a;out.push(t);console.log(j,t.f,t.v,t.same,t.rows)
 fs.writeFileSync("测量.json",JSON.stringify({base,ids:ids.length,out}))
 }
 await c.query('ROLLBACK')
 if(out.length!==48||out.some(t=>!t.same)) throw new Error('查询结果未通过一致性检查')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>c.end())
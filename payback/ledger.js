import {allocate} from './public/math.js'
export {allocate}
export const ledger=async db=>{
 const {rows}=await db.query("SELECT DISTINCT ON (uid) uid,fen,revision FROM payback.cost_history ORDER BY uid,revision DESC")
 return {version:Math.max(0,...rows.map(v=>Number(v.revision))),costs:Object.fromEntries(rows.filter(v=>v.fen!==null).map(v=>[v.uid,Number(v.fen)]))}
}
export async function save(pool,body){
 if(!Number.isSafeInteger(body?.version))return 400
 const {ids,mode,fen,scope='custom'}=body
 if(!['all','live','custom'].includes(scope))return 400
 const client=await pool.connect()
 let transaction=false
 try{
  await client.query('BEGIN READ WRITE')
  transaction=true
  await client.query('SELECT pg_advisory_xact_lock(228002, 801)')
  const current=await ledger(client)
  if(current.version!==body.version)return 409
  const rows=allocate(ids,mode,fen,current.costs)
  if(!rows)return 400
  const valid=await client.query(`SELECT uid, bool_or(NOT deleted) AS live FROM payback.identities
   WHERE plan='plus' GROUP BY uid`)
  const eligible=new Set(valid.rows.filter(v=>scope!=='live'||v.live).map(v=>Number(v.uid)))
  if(ids.some(id=>!eligible.has(id))||(scope!=='custom'&&eligible.size!==ids.length))return 409
  await client.query('INSERT INTO payback.cost_history(uid,fen) SELECT * FROM unnest($1::bigint[], $2::bigint[])',[rows.map(v=>v[0]),rows.map(v=>v[1])])
  await client.query('COMMIT')
  transaction=false
  return 200
 }finally{
  try{if(transaction)await client.query('ROLLBACK')}finally{client.release()}
 }
}

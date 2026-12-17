import http from 'node:http'
import {readFileSync} from 'node:fs'
import pg from 'pg'
import {ledger,save} from './ledger.js'
const env=process.env
const config={a:Number(env.ROUTER_A),c:Number(env.ROUTER_C),rate:Number(env.USD_PER_CNY),weight:Number(env.IDLE_WEIGHT),model:env.MODEL}
const prices=[config.weight,Number(env.UNCACHED_PER_MILLION),Number(env.CACHED_PER_MILLION)]
const owner=Number(env.ROUTER_OWNER)
if(!env.SITE_ORIGIN || !env.PGPASSWORD || !Number.isSafeInteger(owner) || owner<=0 || !config.model ||
   ![config.a,config.c,config.rate,...prices].every(Number.isFinite))throw Error('Missing configuration')
const pool=new pg.Pool({max:2, connectionTimeoutMillis:3000, idleTimeoutMillis:45000, application_name:'plus_payback'})
pool.on('error',e=>console.error('database',e.code))
const sql=readFileSync('report.sql','utf8')
const assets=new Map(['index.html','style.css','app.js','math.js'].map((p,i)=>['/payback/'+(i?p:''),[readFileSync('public/'+p),['text/html','text/css','text/javascript','text/javascript'][i]]]))
let cached, until=0, inflight
async function report(fresh=false){
 if(!fresh&&Date.now()<until)return cached
 if(!inflight)inflight=pool.query(sql,prices).then(({rows})=>{
   const data=rows[0].report
   const groups=new Map()
   for(const row of data.accounts||[]){
     const list=groups.get(row.uid)||[]
     list.push(row);groups.set(row.uid,list)
   }
   data.accounts=Array.from(groups.values(),list=>{
     const live=list.filter(a=>!a.deleted)
     const primary=live.find(a=>a.enabled)||live[0]||list[0]
     const latest=[...(live.length?live:list)].sort((a,b)=>(Date.parse(b.checked)||0)-(Date.parse(a.checked)||0))[0]
     return {...primary,h5:latest.h5,d7:latest.d7,hreset:latest.hreset,dreset:latest.dreset,checked:latest.checked,
       groups:[...new Set(live.flatMap(a=>a.groups))], ids:list.map(a=>a.id), removedIds:list.filter(a=>a.deleted).map(a=>a.id)}
   })
   cached=data;until=Date.now()+12000;return cached
 }).finally(()=>inflight=null)
 return inflight
}
async function authorize(header){
 if(!/^Bearer [\w.-]+$/i.test(header||''))return 401
 const res=await fetch('http://sub2api:8080/api/v1/auth/me',{headers:{authorization:header},signal:AbortSignal.timeout(4500),redirect:'error'})
 if(!res.ok){await res.body?.cancel();return res.status===401?401:res.status===403?403:503}
 const me=(await res.json()).data
 return me?.id===owner && me.role==='admin' && me.status==='active'?200:403
}
const server=http.createServer(async(req,res)=>{
 function send(code,body='',type='text/plain'){
   res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"})
   res.end(body)
 }
 try{
   const path=req.url.split('?')[0]
   const write=path==='/payback/costs' && req.method==='POST'
   if(req.method!=='GET'&&!write)return send(405)
   if(path==='/health'){await pool.query('SELECT 1 FROM payback.identities LIMIT 1');return send(200,'ok')}
   if(assets.has(path))return send(200,...assets.get(path))
   if(!write&&path!=='/payback/data')return send(404)
   const status=await authorize(req.headers.authorization)
   if(status!==200)return send(status)
   if(write){
     if(req.headers.origin!==env.SITE_ORIGIN||req.headers['content-type']!=='application/json')return send(403)
     let raw=''
     for await(const chunk of req){raw+=chunk;if(raw.length>12000)return send(413)}
     let data
     try{data=JSON.parse(raw)}catch{return send(400)}
     return send(await save(pool,data))
   }
   const [data,book]=await Promise.all([report(req.url.endsWith("?fresh=1")),ledger(pool)])
   return send(200,JSON.stringify({...data,...book,config}),'application/json')
 }catch(e){console.error('request failed',e.code||e.name);return send(503)}
})
server.listen(8080,'0.0.0.0')

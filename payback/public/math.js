export let RATE=10
export function setRate(n){
 if(!Number.isFinite(n)||n<=0)throw Error('Invalid valuation')
 RATE=n
}
export function totals(list){
 const sum={gross:0,loss:0,requests:0,cached:0,tokens:0,switches:0,last:0}
 for(const row of list){
  for(const key of ['gross','loss','requests','cached','tokens','switches'])sum[key]+=row[key]
  sum.last=Math.max(sum.last,row.last)
 }
 sum.net=sum.gross-sum.loss
 sum.recovered=Number((sum.net/RATE).toFixed(10))
 return sum
}
export function calculate(data){
 const rows=data.accounts.map(a=>{
  const list=data.buckets.filter(v=>v.uid===a.uid)
  const cost=data.costs[a.uid]==null?null:data.costs[a.uid]/100
  return {...a,...totals(list),cost,list}
 })
 const live=rows.filter(a=>!a.deleted)
 const removed=rows.filter(a=>a.deleted)
 const priced=rows.filter(a=>a.cost!==null)
 const stranded=removed.reduce((s,a)=>s+Math.max(0,(a.cost??0)-a.recovered),0)
 const share=live.length?stranded/live.length:0
 for(const a of rows){
  a.share=a.deleted?0:share
  a.target=a.cost===null?null:a.cost+a.share
  a.left=a.target===null?null:Math.max(0,a.target-a.recovered)
  a.progress=a.target===null?null:(a.target===0?1:a.recovered/a.target)
  if(a.left!==null&&a.left<1e-9)a.left=0
  a.done=a.left===0
 }
 const spent=priced.reduce((s,a)=>s+a.cost,0)
 const recovered=priced.reduce((s,a)=>s+a.recovered,0)
 return {rows,live,removed,priced,share,stranded,spent,recovered,total:totals(data.buckets),roi:spent?recovered/spent:null}
}

// Keep sums in integer fen. The server supplies its own locked snapshot.
export function allocate(ids,mode,fen,costs={}){
 if(!Array.isArray(ids)||!ids.length||ids.length>500||!ids.every(id=>Number.isSafeInteger(id)&&id>0)||new Set(ids).size!==ids.length)return null
 if(!['clear','total','each','pool','increment'].includes(mode))return null
 if(mode!=='clear'&&(!Number.isSafeInteger(fen)||fen<0||fen>1000000000))return null
 if((mode==='pool'||mode==='increment')&&fen===0)return null
 const sorted=ids.slice().sort((a,b)=>a-b)
 if(mode==='clear')return sorted.map(uid=>[uid,null])
 if(mode==='each')return sorted.map(uid=>[uid,fen])
 const total=mode==='pool'?fen+sorted.reduce((sum,id)=>sum+(costs[id]??0),0):fen
 if(total>0&&total<sorted.length&&mode!=='increment')return null
 const base=Math.floor(total/sorted.length),remainder=total%sorted.length
 const result=sorted.map((uid,i)=>[uid,base+Number(i<remainder)+(mode==='increment'?(costs[uid]??0):0)])
 if(result.some(([,v])=>!Number.isSafeInteger(v)||v<0||v>1000000000))return null
 return result
}
// Split one rounded total of 1,000 tenths so the two labels always add to 100%.
export function spendShare(rows,period,onlyPlus=false){
 const amount=id=>rows.reduce((s,r)=>r.gid===id&&r.period===period?s+Number(onlyPlus?r.plus_amount:r.amount):s,0)
 const a=amount('A'),c=amount('C'),total=a+c
 const [ratioA,ratioC]=splitRatio(a,c)
 return {a,c,total,ratioA,ratioC}
}

// Timestamps are seconds since epoch. The dashboard uses fixed UTC+8 bins.
export function groupTimeline(series,range,now,onlyPlus=false){
 const rows=series.filter(r=>r.period===range)
 const day=86400
 const step=range==='5h'?1800:range==='today'||range==='24h'?3600:day
 const floor=t=>Math.floor((t+28800)/step)*step-28800
 const start=range==='today'?Math.floor((now+28800)/day)*day-28800:
  range==='all'?rows.reduce((min,r)=>Math.min(min,r.slot),floor(now)):
  now-({'5h':18000,'24h':day,'7d':7*day})[range]
 const first=floor(start)
 const count=1+(floor(now)-first)/step
 const span=Math.max(1,Math.ceil(count/30))*step
 const slots=Array.from({length:Math.ceil(count*step/span)},(_,j)=>{
  const t=first+j*span
  return {t,start:Math.max(t,start),end:Math.min(now,t+span),a:0,c:0}
 })
 for(const r of rows){
  const cell=slots[Math.floor((r.slot-first)/span)]
  if(cell&&(r.gid==='A'||r.gid==='C'))cell[r.gid==='A'?'a':'c']+=Number(onlyPlus?r.plus_amount:r.amount)
 }
 return {slots,span}
}
export function splitRatio(a,b){
 const total=a+b
 if(!total)return [null,null]
 const tenths=Math.round(a/total*1000)
 return [tenths/1000,(1000-tenths)/1000]
}

// Simulate one busy session per group, reusing its current account until dry.
// Quotas are USD equivalents from the same policy as the gateway, not invoices.
export function firstGap(accounts,policy,now,rate,hours=12){
 if(!(rate>0))return null
 const stamp=v=>Date.parse(v)/1000
 const cap=(value,reset,limit)=>{
  if(reset<=now)return limit
  if(value==null||!Number.isFinite(Number(value)))return 0
  return limit*Math.max(0,Math.min(1,1-Number(value)/100))
 }
 const pool=accounts.filter(a=>!a.deleted&&a.enabled&&a.groups.includes(policy.gid)).map(a=>{
  const hr=stamp(a.hreset),wr=stamp(a.dreset)
  return {uid:a.uid,h:cap(a.h5,hr,policy.five_usd),w:cap(a.d7,wr,policy.week_usd),
   hr:hr>now&&Number(a.h5)>0?hr:0,wr:wr>now?wr:0,blocked:stamp(a.blocked_until)||0}
 }).sort((a,b)=>a.uid-b.uid)
 let current=pool.find(a=>a.uid===policy.recent)
 const available=a=>a.blocked<=clock&&a.h>1e-8&&a.w>1e-8
 let clock=now
 for(let minute=0;minute<hours*60;minute++,clock+=60){
  for(const a of pool){
   if(a.hr&&a.hr<=clock){a.h=policy.five_usd;a.hr=0}
   if(a.wr&&a.wr<=clock){a.w=policy.week_usd;a.wr=0}
  }
  let demand=rate/60
  while(demand>1e-8){
   if(!current||!available(current))current=pool.find(available)
   if(!current)return clock
   if(!current.hr)current.hr=clock+18000
   const used=Math.min(current.h,current.w,demand)
   current.h-=used;current.w-=used;demand-=used
   if(!available(current)){pool.splice(pool.indexOf(current),1);pool.push(current);current=null}
  }
 }
 return null
}
export function demandForecast(accounts,policy,now){
 const rate=.3*policy.h1+.4*policy.h3+.3*policy.h5
 const high=Math.max(policy.h30??0,policy.h1,policy.h3,policy.h5)
 const enough=policy.requests>=5&&rate>0
 const gap=enough?firstGap(accounts,policy,now,rate):null
 const stress=enough?firstGap(accounts,policy,now,high):null
 return {rate,high,enough,gap,stress,
   keyEnd:enough&&policy.key_remaining!=null?now+3600*policy.key_remaining/rate:null,
   lossRate:policy.bill>0?policy.waste/policy.bill:null,
   hitRate:policy.inputs>0?policy.hits/policy.inputs:null}
}

// Relative times come from the same report snapshot as the quota readings.
export function resetIn(at,now) {
  const seconds=Date.parse(at)/1000-now
  if(!Number.isFinite(seconds))return '暂无时间'
  if(seconds<=0)return '待更新'
  if(seconds<60)return '不到 1 分钟'
  const minutes=Math.ceil(seconds/60)
  if(minutes<60)return minutes+'分'
  if(minutes<1440)return Math.floor(minutes/60)+'时'+(minutes%60?minutes%60+'分':'')
  return Math.floor(minutes/1440)+'天'+(minutes%1440>=60?Math.floor(minutes%1440/60)+'时':'')
}

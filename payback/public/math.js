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

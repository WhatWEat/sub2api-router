import {RATE,setRate,calculate,totals,allocate,spendShare,groupTimeline,splitRatio,demandForecast,resetIn} from './math.js'
const $=id=>document.getElementById(id)
const token=()=>localStorage.getItem('auth_token')
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const fmt=(n,k=2)=>Number(n).toLocaleString('en-US',{minimumFractionDigits:k,maximumFractionDigits:k})
const usd=n=>'$'+fmt(n), yuan=n=>'¥'+fmt(n), pct=n=>n==null?'—':fmt(n*100,1)+'%'
const date=(n,sec=false)=>n?new Date(typeof n==='number'?n*1000:n).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}).slice(5,sec?19:16):'—'
const ids=a=>a.ids.map(id=>'#'+id).join(' / ')
const section=a=>a.groups.length?a.groups.map(n=>n===data.config.a?'A':'C').join(' + '):'未进 A/C'
const status=a=>a.deleted?'已删除':!a.enabled?'暂停':Date.parse(a.blocked_until)>Date.now()?'限额中':'可调度'
const line=(a,b)=>'<div class="row"><span>'+a+'</span><span>'+b+'</span></div>'
let data,book,period=24,tab='accounts',busy=false,filtered=[],exportRows=[],session=0
function gate(title,msg){
 document.querySelector('main').hidden=true
 $('gate').hidden=false;$('actions').hidden=false;$('gateTitle').textContent=title;$('gateMsg').textContent=msg
 $('modal').close()
 data=book=null;filtered=[];exportRows=[]
 for(const id of ['stats','peak','policy','plot','projection','legend','body','list','dialogMeta','dialogActions','modalTitle'])$(id).replaceChildren()
}
async function refresh(force=false,fresh=false){
 if(busy||(!force&&document.hidden))return
 const t=token(),ver=session
 if(!t)return gate('请先登录 Sub2API','请使用站点主管理员账号登录，登录后回到本页即可。')
 busy=true
 try{
  const r=await fetch(fresh?'./data?fresh=1':'./data',{headers:{Authorization:'Bearer '+t},cache:'no-store'})
  if(ver!==session||t!==token())return
  if(r.status===401||r.status===403)return gate(r.status===401?'需要重新登录':'无访问权限','请在新标签页登录站点主管理员账号，然后回到这里。')
  if(!r.ok)throw Error()
  const incoming=await r.json()
  if(t!==token()||ver!==session)return
  data=incoming
  setRate(data.config.rate)
  data.series=data.series.map(row=>({...row,gid:row.gid===data.config.a?'A':row.gid===data.config.c?'C':null}))
  book=calculate(data)
  $('gate').hidden=true;document.querySelector('main').hidden=false
  $('dot').className='';$('stamp').innerHTML='<span>'+date(data.ts,true)+'</span><span class="sync"> 更新 · 每 30 秒同步</span>'
  render()
  const windows=$('quotaDetail')
  if($('modal').open&&windows){
   const account=book.rows.find(a=>a.uid===Number(windows.dataset.uid))
   if(account){
    windows.innerHTML=quotaDetail(account)
    $('modalTitle').textContent='账号 '+ids(account)+' · '+status(account)
   }
  }
  return true
 }catch{
  if(!data)gate('数据暂不可用','请稍后重试。')
  else{$('dot').className='stale';$('stamp').textContent='更新失败 · 上次同步 '+date(data.ts,true)}
 }finally{busy=false}
}
let view='groups',pinned=null
const icons={
 usage:'M3 17l6-6 4 4 8-10 M15 5h6v6',
 loss:'M4 7h16m0 0-4-4m4 4-4 4M20 17H4m0 0 4-4m-4 4 4 4',
 wallet:'M20 8V6H5a2 2 0 0 1 0-4h12v4M3 4v15a2 2 0 0 0 2 2h15v-4M21 11h-5a2 2 0 0 0 0 4h5z',
 goal:'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 8-8m-1 0h2v3'
}
const icon=id=>'<svg aria-hidden="true" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="'+icons[id]+'"/></svg>'
function forecastText(route,f,stress=false){
 if(!f||!f.enough)return '样本不足'
 if(!stress&&route.in_pro)return route.ready_since?'正在观察回切条件':'Pro 已接管'
 const gap=stress?f.stress:f.gap
 const key=stress&&f.keyEnd!=null?data.ts+(f.keyEnd-data.ts)*f.rate/f.high:f.keyEnd
 if(key!=null&&key<=data.ts+43200&&(gap==null||key<gap))return 'Key 约 '+date(key)+' 见底'
 if(gap==null)return '12 小时内预计够用'
 if(gap<=data.ts)return '当前 Plus 余量不足'
 return '约 '+date(gap)+(route.enabled?' 需 Pro':' 出现缺口')
}
function renderCapacity(routes){
 $('peak').innerHTML=routes.map(r=>{
  const name=r.source_id===data.config.a?'A':'C'
  const state=!r.enabled?'削峰关闭':!r.in_pro?'使用本组':r.ready_since?'恢复观察中':'Pro 接管'
  const bars=Array.from({length:r.eligible},(_,i)=>'<i class="'+(i<r.usable?'on':'')+'"></i>').join('')
  const policy=data.forecast?.find(x=>x.gid===r.source_id)
  const f=policy&&demandForecast(data.accounts,policy,data.ts)
  const rate=f?.enough?usd(f.rate)+'/h':'—'
  const efficiency=f?.lossRate==null?'—':pct(1-f.lossRate)
  const warn=f?.gap!=null||r.in_pro||(f?.keyEnd!=null&&f.keyEnd<=data.ts+43200)
  return '<button class="pool pool'+name+'" data-cap="'+r.source_id+'"><span class="row"><b><i class="mark"></i>Plus-'+name+'</b>'+badge(state,!r.in_pro)+'</span>'+
   '<span class="row amount"><strong>'+usd(r.available_usd)+'</strong><span>'+r.usable+' / '+r.eligible+' 个可调度</span></span>'+
   '<span class="segments" aria-hidden="true">'+bars+'</span>'+
   '<span class="speed"><span>预计消耗 <b>'+rate+'</b></span><span>有效率 <b>'+efficiency+'</b></span></span>'+
   '<span class="outlook'+(warn?' risk':'')+'">'+forecastText(r,f)+' <b>›</b></span></button>'
 }).join('')||'<p class="hint">暂无调度信息</p>'
}
function showForecast(id){
 const policy=data.forecast?.find(v=>v.gid===id)
 const route=data.routes.find(v=>v.source_id===id)
 if(!policy||!route)return
 const f=demandForecast(data.accounts,policy,data.ts)
 const forecast=f.enough?usd(f.rate):'样本不足'
 const rates=[['30 分钟',policy.h30],['1 小时',policy.h1],['3 小时',policy.h3],['5 小时',policy.h5]]
 const speed=rates.map(([name,v])=>'<div class="speedLine"><span>'+name+'</span>'+meter(f.high?v/f.high*100:0)+'<b>'+usd(v)+'</b></div>').join('')
 const scenario=(stress)=>{
  const risk=f.enough&&((stress?f.stress:f.gap)!=null||route.in_pro||
    (policy.key_remaining!=null && policy.key_remaining/(stress?f.high:f.rate)<=12))
  return '<div class="scenario"><span>'+(stress?'高负载':'预计负载')+(f.enough?' · '+usd(stress?f.high:f.rate)+'/h':'')+'</span><b class="'+(risk?'warn':'accent')+'">'+forecastText(route,f,stress)+'</b></div>'
 }
 const name=id===data.config.a?'A':'C'
 modal('Plus-'+name+' · 消耗预测',
  '<div class="forecastHero"><div><span>预计每小时消耗</span><strong>'+forecast+'</strong></div>'+
   '<div>'+metric('当前 Plus 余额',usd(route.available_usd))+metric('未来 5 小时需求',f.enough?usd(f.rate*5):'—')+'</div></div>'+
  summary('未来 12 小时',route.usable+' / '+route.eligible+' 个可调度')+
  '<div class="scenarios">'+scenario(false)+scenario(true)+'</div>'+
  (policy.key_remaining!=null?'<div class="tiny">Key 剩余额度 '+usd(policy.key_remaining)+'</div>':'')+
  summary('分组消耗速度','美元 / 小时')+'<div class="speedChart">'+speed+'</div>'+
  summary('近 5 小时效率',fmt(policy.switches||0,0)+' 次切入 · 估算损耗 '+usd(policy.waste||0))+
  '<div class="datums">'+metric('有效用量占比',f.lossRate==null?'—':fmt((1-f.lossRate)*100,2)+'%','positive')+
  metric('切号损耗率',f.lossRate==null?'—':fmt(f.lossRate*100,2)+'%','negative')+metric('缓存命中率',pct(f.hitRate))+'</div>'+
  '<details class="disclosure"><summary>预测方法与限制</summary><p>按近 1、3、5 小时均速的 30%、40%、30% 计算，包含 Pro 接管。高负载取图中四个时段的最高均速。记账金额已包含缓存损耗。</p>'+
  '<p>每组按一个主要任务模拟。每个账号的 5 小时窗口约 '+usd(policy.five_usd)+'，周窗口约 '+usd(policy.week_usd)+'。考虑重置时间、限流和单个生效 Key 的余额。上游实际额度与接管能力可能变化。</p>'+
  '<p>有效率根据本组 Plus 的 '+esc(data.config.model)+' 会话请求计算，等于 1 减去切号损耗占记账金额的比例。</p></details>',
  {glyph:'usage',tone:name.toLowerCase(),meta:'北京时间 '+date(data.ts)+' · '+(route.in_pro?'Pro 接管中':'使用本组')})
}
$('peak').onclick=e=>{
 const b=e.target.closest('[data-cap]')
 if(b)showForecast(Number(b.dataset.cap))
}

function render(){
 const {total:t,spent,roi,priced,recovered,live,removed,share,rows}=book
 const card=(id,title,n,small)=>'<article class="metric '+id+'"><div>'+icon(id)+title+'</div><strong>'+n+'</strong><p>'+small+'</p></article>'
 $('stats').innerHTML=card('wallet','实际投入',priced.length?yuan(spent):'待录入','已录入 '+priced.length+' / '+rows.length+' 个账号')+
 card('usage','累计有效用量',usd(t.net),'折合回收 '+yuan(t.recovered))+
 card('loss','切号损耗',usd(t.loss),'占记账 '+pct(t.gross?t.loss/t.gross:null)+' · '+yuan(t.loss/RATE))+
 card('goal','整体回本率',pct(roi),priced.length?(recovered>=spent?'已超出 ':'距离回本还差 ')+yuan(Math.abs(recovered-spent)):'录入成本后自动计算')
 const routes=data.routes||[]
 renderCapacity(routes)
 const r=routes[0]
 $('policy').textContent=r&&routes.every(v=>v.return_usd===r.return_usd&&v.hold_seconds===r.hold_seconds)?
 '回切条件 · 余额 ≥ '+usd(r.return_usd)+' 持续 '+(r.hold_seconds/60)+' 分钟':
 routes.map(v=>(v.source_id===data.config.a?'A':'C')+' ≥ '+usd(v.return_usd)+' 持续 '+v.hold_seconds/60+' 分钟').join(' · ')
 const missing=removed.filter(a=>a.cost===null).length
 $('projection').textContent='删除分摊 '+(missing===removed.length&&missing?'待录入':yuan(share)+'/号')+' ›'
 $('projection').title='查看已删除账号的成本分摊'
 chart();listing()
}
$('projection').onclick=()=>{
 const {live,removed,share,stranded}=book
 const missing=removed.filter(a=>a.cost===null)
 modal('已删除账号的成本分摊',
  '<div class="forecastHero"><div><span>每个账号承担</span><strong>'+yuan(share)+'</strong></div><div>'+
  metric('未回收差额',yuan(stranded))+metric('参与分摊',live.length+' 个账号')+'</div></div>'+
  summary('已删除账号',removed.length+' 个 · '+missing.length+' 个待录入')+
  (removed.length?'<div class="scenarios">'+removed.map(a=>line('账号 '+ids(a),a.cost===null?'待录入':a.done?'已回本':'转摊 '+yuan(a.left))).join('')+'</div>':'<p class="hint">暂无已删除账号</p>')+
  line('在用账号已回本',live.filter(a=>a.done).length+' / '+live.filter(a=>a.cost!==null).length+' 个已录入账号')+
  '<p class="hint">只有未回收的差额参与均摊。已删除账号保留原进度，分摊额不重复计入总投入。</p>',
  {glyph:'wallet',meta:'按未删除的独立 Plus 身份均摊',actions:missing.length?'<button class="primary" id="deletedEdit">录入剩余 '+missing.length+' 个账号的成本</button>':''})
 if($('deletedEdit'))$('deletedEdit').onclick=()=>edit(missing.map(a=>a.uid))
}
function windowText(b){
 const left=date(b.start),right=date(b.end)
 if(b.end-b.start===86400)return left.slice(0,5)
 return left+' – '+(right.slice(0,5)===left.slice(0,5)?right.slice(6):right)
}
function seriesData(){
 const range=$('range').value,only=$('onlyPlus').checked
 if(view==='groups'){
  const {slots,span}=groupTimeline(data.series,range,data.ts,only)
  return {slots,span,labels:['Plus-A','Plus-C'],note:'按请求时分组 · '+(only?'仅 Plus':'含 Pro 接管')}
 }
 const span=period===24?3600:86400
 const floor=t=>Math.floor((t+28800)/span)*span-28800
 const slots=Array.from({length:period},(_,k)=>{
  const t=floor(data.ts)-(period-1-k)*span
  const b=totals(data.buckets.filter(v=>floor(v.hr)===t))
  const groups=spendShare(data.series.filter(v=>v.slot===t),period===24?'24h':'7d',false)
  return {t,start:t,end:Math.min(data.ts,t+span),a:b.net,c:b.loss,requests:b.requests,groups}
 })
 return {span,slots,labels:['有效用量','切号损耗'],note:'Plus · '+data.config.model+' · Responses'}
}
function chart(){
 const plot=$('plot'),isGroup=view==='groups'
 $('range').hidden=!isGroup;$('planFilter').hidden=!isGroup;$('period').hidden=isGroup
 for(const b of $('views').children)b.setAttribute('aria-pressed',String(b.dataset.view===view))
 const {slots,labels,span,note}=seriesData()
 const total=slots.reduce((s,b)=>[s[0]+b.a,s[1]+b.c],[0,0])
 const ratios=splitRatio(...total)
 const oldFocus=plot.contains(document.activeElement)?document.activeElement.dataset.t:null
 $('distribution').classList.toggle('costMode',!isGroup)
 $('legend').innerHTML='<strong>'+usd(total[0]+total[1])+'</strong><div class="keys">'+labels.map((v,k)=>
  '<div><i class="mark key'+k+'"></i>'+v+' <b>'+usd(total[k])+'</b> <span>'+pct(ratios[k])+'</span></div>').join('')+'</div>'
 $('chartNote').textContent=note
 const peak=Math.max(...slots.map(v=>v.a+v.c))
 const scale=10**Math.floor(Math.log10((peak||1)/4))
 const unit=([1,1.5,2,2.5,3,4,5,6,8,10].find(n=>n*scale*4>=peak)||10)*scale
 const max=4*unit
 const width=plot.clientWidth||300
 const skip=Math.ceil(slots.length/Math.max(2,Math.floor(width/(span>=86400?52:49))))
 const tick=j=>'<div class="tick" style="bottom:'+25*j+'%"><span>$'+Number((unit*j).toPrecision(4))+'</span></div>'
 plot.innerHTML=Array.from({length:5},(_,j)=>tick(j)).join('')+
  '<div class="bars">'+slots.map((b,j)=>{
   const title=windowText(b)
   const xdate=date(b.t)
   const label=span>=86400?xdate.slice(0,5):(j===0?date(b.start):xdate).slice(6)
   const parts=splitRatio(b.a,b.c)
   const aria=labels.map((v,k)=>v+' '+usd(k?b.c:b.a)+' '+pct(parts[k])).join('，')
   const height=(b.a+b.c)*100/max
   return '<button type="button" data-t="'+b.t+'" aria-label="'+title+'，'+aria+'" class="barcol"><span class="stack" style="height:'+height+'%">'+
    (height?'<i style="flex:'+b.a+'"></i><i style="flex:'+b.c+'"></i>':'')+'</span>'+
    (j%skip===0?'<span class="axis">'+label+'</span>':'')+'</button>'
  }).join('')+'</div><div class="tip" id="tip" role="tooltip" hidden></div>'
 const cols=Array.from(plot.querySelectorAll('.barcol'))
 const tip=$('tip')
 const hide=()=>{for(const b of cols)b.classList.remove('active');tip.hidden=true}
 function show(j){
  const b=slots[j],col=cols[j]
  if(!b)return hide()
  const parts=splitRatio(b.a,b.c)
  const splitLine=(label,cost,ratio,k)=>'<div class="tipLine"><span><i class="mark key'+k+'"></i>'+label+'</span><b>'+usd(cost)+'</b><em>'+pct(ratio)+'</em></div>'
  tip.innerHTML='<div class="tipTitle">'+windowText(b)+'</div>'+
   labels.map((v,k)=>splitLine(v,k?b.c:b.a,parts[k],k)).join('')+
   '<div class="tipTotal"><span>'+(isGroup?'合计':b.requests+' 次请求')+'</span><b>'+usd(b.a+b.c)+'</b></div>'+
   (!isGroup&&b.groups.total?'<div class="tipExtra">同段分组记账占比<br>Plus-A '+pct(b.groups.ratioA)+'　Plus-C '+pct(b.groups.ratioC)+'</div>':'')
  cols.forEach((c,i)=>c.classList.toggle('active',j===i))
  tip.hidden=false
  const x=col.offsetLeft,room=plot.clientWidth-tip.offsetWidth
  tip.style.left=Math.min(Math.max(-30,x>plot.clientWidth/2?x-tip.offsetWidth-8:x+col.offsetWidth+8),room)+'px'
  tip.style.top=Math.max(-32,(plot.clientHeight-tip.offsetHeight)/2)+'px'
 }
 for(const [j,col] of cols.entries()){
  col.onpointerenter=e=>{if(e.pointerType!=='touch')show(j)}
  col.onfocus=()=>show(j)
  col.onclick=()=>{pinned=pinned===col.dataset.t?null:col.dataset.t;if(pinned)show(j);else hide()}
  col.onkeydown=e=>{
   if(e.key==='Escape'){pinned=null;hide();col.blur()}
   if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    e.preventDefault();pinned=null;cols[j+(e.key==='ArrowLeft'?-1:1)]?.focus()
   }
  }
  col.onblur=()=>{if(!pinned&&!plot.matches(':hover'))hide()}
 }
 plot.onpointerleave=()=>{if(!pinned)hide();else show(cols.findIndex(b=>b.dataset.t===pinned))}
 const focused=cols.find(c=>c.dataset.t===oldFocus)
 if(focused)focused.focus({preventScroll:true})
 if(pinned&&!cols.some(c=>c.dataset.t===pinned))pinned=null
 if(pinned)show(cols.findIndex(c=>c.dataset.t===pinned))
 else if(!focused){
  const hovered=cols.findIndex(c=>c.matches(':hover'))
  if(hovered>=0)show(hovered)
 }
}
document.addEventListener('pointerdown',e=>{
 if(!e.target.closest('.barcol')){
  pinned=null
  if($('tip'))$('tip').hidden=true
  $('plot').querySelector('.active')?.classList.remove('active')
 }
})
$('views').onclick=e=>{
 if(e.target.dataset.view){view=e.target.dataset.view;pinned=null;chart()}
}
$('range').onchange=$('onlyPlus').onchange=()=>{pinned=null;chart()}
let redraw
window.addEventListener('resize',()=>{clearTimeout(redraw);redraw=setTimeout(()=>{if(data)chart()},100)})
const badge=(v,on=false)=>'<span class="badge '+(on?'done':'')+'">'+v+'</span>'
function progress(a){
 if(a.cost===null)return '<button class="editcost" data-edit="'+a.uid+'">＋ 录入成本</button>'
 return '<div class="progress"><b class="'+(a.done?'gain':'')+'">'+pct(a.progress)+'</b><div class="track"><b class="'+(a.done?'met':'')+'" style="width:'+Math.min(100,a.progress*100)+'%"></b></div><small>'+(a.done?'已回本':(a.deleted?'转摊 ':'还差 ')+yuan(a.left))+'</small></div>'
}
const quota=v=>v==null?'—':Number(v)+'%'
function listing(){
 const key=$('search').value.trim().toLowerCase().replace(/^#/,'')
 const opt=$('scope').value
 const check=a=>({all:true,active:!a.deleted,open:!a.done&&a.cost!=null,done:a.done,pending:a.cost===null,past:a.deleted,none:!a.deleted&&!a.groups.length,A:a.groups.includes(data.config.a),C:a.groups.includes(data.config.c)})[opt]
 const order=$('order').value
 const sortable=a=>order==='id'?-a.uid:order==='pct'?a.loss/(a.gross||1):a[order]
 filtered=book.rows.filter(a=>check(a)&&(!key||a.ids.some(i=>String(i)===key)||(!/^\d+$/.test(key)&&a.label.toLowerCase().includes(key)))).sort((a,b)=>sortable(b)-sortable(a)||a.uid-b.uid)
 const accounts=tab==='accounts'
 $('order').hidden=!accounts
 const rows=accounts?filtered:data.changes.filter(e=>filtered.some(a=>a.uid===e.uid) && (!['A','C'].includes(opt)||e.gid===data.config[opt.toLowerCase()]))
 $('count').textContent=accounts?rows.length+' 个账号 · 含已删除 '+filtered.filter(a=>a.deleted).length+' 个':'最近 '+rows.length+' 条 · 最多 500 条'
 const cols=accounts?['账号 / 任务组','原始投入','分摊成本','折合回收','回本进度','切号损耗','重置倒计时 / 已用','详情']:['时间','请求组','切换路径','上下文','命中率','首条费用','损耗估算','折合损耗']
 exportRows=[accounts?['账号','任务组','状态','原始投入 CNY','分摊 CNY','回收 CNY','有效 USD','损耗 USD','损耗 CNY','回本进度','未收回 CNY','5h','7d','请求数','切号次数']:cols]
 const head='<thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead>'
 $('list').innerHTML=!rows.length?'<div class="empty">没有符合条件的记录</div>':'<table class="'+(accounts?'acct':'events')+'">'+head+'<tbody>'+rows.map(a=>{
  let cells
  if(accounts){
   exportRows.push([ids(a),section(a),status(a),a.cost,a.share,a.recovered,a.net,a.loss,a.loss/RATE,pct(a.progress),a.left,a.h5,a.d7,a.requests,a.switches])
   cells=['<b>'+ids(a)+'</b>'+badge(a.deleted?'已删除':a.groups.length?'Plus-'+section(a):'未进 A/C')+(a.deleted||status(a)==='可调度'?'':badge(status(a)))+'<small class="textcut">'+esc(a.label)+'</small>',
    a.cost==null?'—':'<button class="detail" data-edit="'+a.uid+'">'+yuan(a.cost)+'</button>',a.deleted?'—':yuan(a.share),
    '<b>'+yuan(a.recovered)+'</b><small>'+usd(a.net)+'</small>',progress(a),
    '<span class="loss">'+usd(a.loss)+'</span><small>'+pct(a.gross?a.loss/a.gross:null)+'</small>',
    quotaCell(a),'<button class="detail" data-info="'+a.uid+'">明细 ›</button>']
  }else{
   cells=[date(a.ts,true),({[data.config.a]:'Plus-A',[data.config.c]:'Plus-C'})[a.gid]||'其他','#'+a.src+' → #'+a.uid,fmt(a.n,0),pct(a.n?a.c/a.n:null),usd(a.gross),usd(a.loss),yuan(a.loss/RATE)]
   exportRows.push(cells.slice())
   cells[0]+=a.gap>1800?badge('长间隔'):(!a.confirmed?badge('参考前次'):'')
  }
  return '<tr '+(accounts?'class="link" data-info="'+a.uid+'"':'')+'>'+cells.map((c,i)=>'<td data-label="'+cols[i]+'" class="'+(accounts&&i===6?'limits':accounts&&i===4?'prog':'')+'">'+c+'</td>').join('')+'</tr>'
 }).join('')+'</tbody></table>'
}
function modal(title,html,{glyph='usage',meta='',actions='',tone='a'}={}){
 const dialog=$('modal')
 dialog.dataset.tone=tone
 $('body').oninput=null
 $('modalTitle').textContent=title
 $('dialogIcon').innerHTML=icon(glyph)
 $('dialogMeta').textContent=meta
 $('body').innerHTML=html
 $('dialogActions').innerHTML=actions
 if(!dialog.open)dialog.showModal()
 $('close').focus({preventScroll:true})
 $('body').scrollTop=0
}
const metric=(label,value,style='')=>'<div class="datum '+style+'"><span>'+label+'</span><b>'+value+'</b></div>'
const summary=(title,note='')=>'<div class="row sectionTitle"><h3>'+title+'</h3><small>'+note+'</small></div>'
const meter=(value,tone='')=>'<div class="meter '+tone+'"><i style="width:'+Math.min(100,Math.max(0,value||0))+'%"></i></div>'
const quotaFields=a=>[['5h',a.h5,a.hreset],['7d',a.d7,a.dreset]]
function countdown(at){
 const time=Date.parse(at)/1000
 const valid=Number.isFinite(time)
 return '<time'+(valid?' datetime="'+new Date(time*1000).toISOString()+'"':'')+' title="'+(valid?'北京时间 '+date(at,true):'暂无重置时间')+'">'+resetIn(at,data.ts)+'</time>'
}
function quotaCell(a){
 if(a.deleted)return '—'
 return '<div class="quotaCell">'+quotaFields(a).map(([unit,value,at])=>
  '<div><span>'+unit+'</span>'+countdown(at)+'<b class="'+(Number(value)>=95?'warn':'')+'">'+quota(value)+'</b></div>'
 ).join('')+'</div>'
}
function quotaDetail(a){
 if(a.deleted)return '<p class="hint">已删除账号不再承担分摊，仅将其未回收成本转给其余账号。</p>'
 return summary('额度窗口','快照 '+date(a.checked))+
  '<div class="windows">'+quotaFields(a).map(([unit,value,at])=>
   '<section><div class="row"><b>'+unit+' 已用 '+quota(value)+'</b>'+countdown(at)+'</div>'+
   meter(Number(value),Number(value)>=95?'hot':'')+
   '<small>'+(Number.isFinite(Date.parse(at))?(Date.parse(at)/1000>data.ts?'重置于 ':'上次预计重置 ')+date(at):'暂无重置时间')+'</small></section>'
  ).join('')+'</div>'
}
function info(uid){
 const a=book.rows.find(r=>r.uid===uid)
 if(!a)return
 const delta=a.target==null?null:a.recovered-a.target
 const changes=data.changes.filter(e=>e.uid===uid).slice(0,5)
 const label=a.cost==null?'待录入成本':(a.done?'超出目标 ':a.deleted?'转摊金额 ':'距离回本 ')+yuan(Math.abs(delta))
 const progress=a.progress==null?0:Math.min(1,a.progress)
 const hero='<div class="accountHero"><div class="dial" style="--done:'+progress*360+'deg"><div><b>'+pct(a.progress)+'</b><span>回本进度</span></div></div>'+
  '<div><span>折合回收</span><strong>'+yuan(a.recovered)+(a.target===null?'':'<small> / '+yuan(a.target)+'</small>')+'</strong><div class="accent">'+label+'</div></div></div>'
 const costs='<div class="datums">'+metric('原始投入',a.cost==null?'—':yuan(a.cost))+metric('分摊成本',a.deleted?'—':yuan(a.share))+metric('回本所需用量',a.target==null?'—':usd(a.target*RATE))+'</div>'
 const usage=summary('用量与损耗',fmt(a.requests,0)+' 次请求')+
  '<div class="datums">'+metric('累计记账',usd(a.gross))+metric('有效用量',usd(a.net),'positive')+metric('切号损耗',usd(a.loss),'negative')+'</div>'+
  '<div class="splitText"><span>缓存命中 <b>'+pct(a.tokens?a.cached/a.tokens:null)+'</b></span><span>切入 '+a.switches+' 次 · 损耗折合 '+yuan(a.loss/RATE)+'</span></div>'+
  '<div class="tiny">最近请求 '+date(a.last,true)+'</div>'
 const merged=a.ids.length>1?'<details class="disclosure"><summary>合并的上游记录 · '+a.ids.length+' 条</summary>'+a.ids.map(i=>{
  const v=totals(a.list.filter(b=>b.account_id===i))
  return line('#'+i+(a.removedIds.includes(i)?'（已删除）':'')+' · '+v.requests+' 次','有效 '+usd(v.net))
 }).join('')+'<p>这些记录来自同一身份，成本只计一次。</p></details>':''
 const history=changes.length?'<details class="disclosure"><summary>最近切入 · '+changes.length+' 条</summary>'+changes.map(e=>line(date(e.ts)+' · #'+e.src+' → #'+e.uid,'损耗 '+usd(e.loss))).join('')+'</details>':''
 modal('账号 '+ids(a)+' · '+status(a),hero+costs+'<div id="quotaDetail" data-uid="'+a.uid+'">'+quotaDetail(a)+'</div>'+usage+merged+history,{
  glyph:'goal',tone:a.groups[0]===data.config.c?'c':'a',
  meta:(a.groups.length?'Plus-'+section(a)+' · ':'')+a.label,
  actions:'<button id="events">查看切号记录</button><button id="modify" class="primary">编辑投入</button>'
 })
 $('modify').onclick=()=>edit([uid])
 $('events').onclick=()=>{$('modal').close();$('scope').value='all';$('search').value=String(uid);setTab('events');$('tabs').scrollIntoView()}
}
function edit(preselected,adding=false){
 const {version,costs}=data,rows=[...book.rows].sort((a,b)=>a.uid-b.uid)
 const chosen=new Set(preselected)
 const windowIdLabel=uid=>{const a=rows.find(r=>r.uid===uid);return ids(a)+' · '+a.label}
 const single=rows.find(a=>a.uid===preselected[0])
 const spent=rows.reduce((s,a)=>s+(costs[a.uid]??0),0)
 const money=fen=>yuan(fen/100)
 const modes=adding?'<option value="pool">合并后重新均摊</option><option value="increment">仅均摊新增金额</option>':'<option value="total">按总价覆盖</option><option value="each">每号单价</option><option value="clear">移除成本记录</option>'
 modal(adding?'追加投入':'编辑账号成本',
 '<p class="hint">'+(adding?'只需填写新增金额。未录入成本的账号按零元计算。':'修改选中账号的原始成本。如需加钱，请用首页的「追加投入」。')+'</p>'+
 '<label class="moneyTitle" for="money">'+(adding?'本次追加金额（元）':'人民币投入（元）')+'</label><div class="money"><div class="moneyInput"><span>¥</span><input id="money" inputmode="decimal" placeholder="0.00" autocomplete="off"></div><select id="mode" aria-label="分摊方式">'+modes+'</select></div>'+
 summary('参与账号')+'<div class="quick"><button data-pick="all">全部账号</button><button data-pick="live">仅在用</button><button data-pick="empty">未录成本</button><button data-pick="removed">已删除</button><button data-pick="clear">取消选择</button></div>'+
 '<details id="selection" '+(adding?'':'open')+'><summary id="chosen"></summary>'+
 '<div class="picker">'+rows.map(a=>'<label class="pick"><input type="checkbox" value="'+a.uid+'" '+(adding||chosen.has(a.uid)?'checked':'')+'><b>'+ids(a)+'</b><small>'+esc(a.label)+'</small><span>'+(a.deleted?'已删除 · ':'')+(a.cost==null?'待录入':money(costs[a.uid]))+'</span></label>').join('')+'</div></details>'+
 '<div id="preview" aria-live="polite" class="estimate"></div><p class="hint" id="replace"></p>',
 {glyph:'wallet',meta:adding?'原有投入将自动计入':'按人民币记录原始投入',
 actions:'<span class="warn" id="msg" role="alert"></span><button id="cancelEdit">取消</button><button id="save" class="primary">'+(adding?'确认追加':'保存成本')+'</button>'})
 $('cancelEdit').onclick=()=>$('modal').close()
 const checks=Array.from(document.querySelectorAll('.pick input'))
 if(!adding&&preselected.length===1){
  $('selection').addEventListener('toggle',()=>{
   if($('selection').open)checks.find(c=>c.checked)?.scrollIntoView({block:'nearest'})
  })
  if(single?.cost!=null)$('money').value=single.cost.toFixed(2)
  $('selection').open=false
 }
 const input=$('money'),btn=$('save'),msg=$('msg')
 let saving=false
 function preview(){
  const picked=rows.filter((a,i)=>checks[i].checked)
  const ids=picked.map(a=>a.uid)
  const m=$('mode').value,clear=m==='clear'
  const v=input.value.trim()
  const amount=clear?null:/^(?:\d+|\d*\.\d{1,2})$/.test(v)?Math.round(Number(v)*100):NaN
  const split=allocate(ids,m,amount,costs)
  const old=picked.reduce((sum,a)=>sum+(costs[a.uid]??0),0)
  const removed=picked.filter(a=>a.deleted).length
  const fresh=picked.filter(a=>a.cost===null).length
  const scope=ids.length===rows.length?'all':!removed&&ids.length===rows.filter(a=>!a.deleted).length?'live':'custom'
  for(const b of document.querySelectorAll('[data-pick]'))b.setAttribute('aria-pressed',String(b.dataset.pick===scope&&ids.length>0))
  $('chosen').textContent=ids.length===1?'已选 '+windowIdLabel(ids[0]):'已选 '+ids.length+' 个账号 · '+fresh+' 个未录入 · '+removed+' 个已删除'
  input.disabled=clear
  btn.disabled=saving||!split
  let html=line('选中账号原投入',money(old))
  if(split){
   const newTotal=split.reduce((s,[,x])=>s+(x??0),0)
   const values=split.map(([id,x])=>m==='increment'?x-(costs[id]??0):x)
   const min=Math.min(...values),max=Math.max(...values)
   if(adding)html+=line('本次追加','＋ '+money(amount))
   html+=line('选中账号新投入','<b>'+money(newTotal)+'</b>')
   if(!clear)html+=line(m==='increment'?'每号新增':'每号原始成本',money(min)+(min===max?'':' – '+money(max)))
   html+=line('全账本投入','<b>'+money(spent)+' → '+money(spent-old+newTotal)+'</b>')
  }else html+='<p class="hint">'+(!ids.length?'请选择参与分摊的账号。':v?'请输入有效金额，最多两位小数。追加金额须大于零。':'输入金额后查看分摊结果。')+'</p>'
  $('preview').innerHTML=html
  const description={pool:'原投入加本次金额，再按选中账号数重新均摊。',increment:'仅把本次金额平分后加到各号原投入。',total:'选中的原始成本将被新总价覆盖。',each:'每个选中账号将使用相同的单价。',clear:'选中账号将恢复为待录入。'}
  $('replace').textContent=description[m]+(removed?'已选的已删除账号也会更新，未回收差额将重新分摊。':'未选账号的原始成本保持不变。')
  return {ids,mode:m,fen:amount,version,scope}
 }
 $('body').oninput=()=>{msg.textContent='';preview()}
 for(const b of document.querySelectorAll('[data-pick]'))b.onclick=()=>{
  const kind=b.dataset.pick
  checks.forEach((c,j)=>c.checked=kind==='all'||(kind==='live'&&!rows[j].deleted)||(kind==='empty'&&rows[j].cost===null)||(kind==='removed'&&rows[j].deleted))
  msg.textContent=''
  if(kind==='clear')$('selection').open=true
  preview()
 }
 preview()
 btn.onclick=async()=>{
  if(saving)return
  const payload=preview()
  if(btn.disabled)return
  if(!adding&&rows.some(a=>payload.ids.includes(a.uid)&&a.cost!==null)&&!confirm('确认'+(payload.mode==='clear'?'移除':'覆盖')+'选中账号的已有成本？'))return
  saving=true
  btn.disabled=true
  btn.textContent='保存中…'
  try{
   const res=await fetch('./costs',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token()},body:JSON.stringify(payload)})
   if(res.status===409){msg.textContent='账号或成本已变化，请关闭后重新打开核对。';await refresh(true,true);return}
   if(!res.ok)throw Error()
   if(btn===$('save'))$('modal').close()
   while(busy)await new Promise(resolve=>setTimeout(resolve,100))
   await refresh(true)
  }catch{msg.textContent='保存结果未确认，请刷新并核对总额后再操作。'}
  finally{btn.textContent=adding?'确认追加':'保存成本'}
 }
}
$('modal').onclose=()=>{$('body').oninput=null}
$('modal').onclick=e=>{
 if(e.target!==$('modal'))return
 const r=e.target.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close()
}
$('help').onclick=()=>{
 const sections=[
  ['额度与消耗预测','以近 1、3、5 小时记账均速的 30%、40%、30% 加权，每分钟模拟一次未来 12 小时的消耗与重置。高负载额外参考近 30 分钟的速度。可在分组明细里查看两种情景。'],
  ['5h / 7d 额度','列表先显示距离上游重置还有多久，右侧为已用比例。倒计时根据上游最近的快照计算。时间已过但还未拿到新快照时显示“待更新”。'],
  ['分组消耗占比','按请求当时所属分组计算各组记账金额占两组合计的比例，包含全部模型与接口。勾选「仅 Plus」可排除 Pro 等其他上游。图表首尾只计算所选范围内的请求。'],
  ['回本与分摊','有效用量 = 累计记账 − 估算切号损耗。每投入 ¥1 需产生 $'+RATE+' 有效用量。单号按原始投入与分摊成本之和计算目标，未录入成本不计入整体回本率。整体回本率只统计原始投入，已删除账号的未回收差额只分摊一次。'],
  ['成本录入','追加投入默认合并原始成本后重新均摊。若要保留买入价差，请选「仅均摊新增金额」。金额精确到分，余分按编号从小到大分配。重复导入的同一身份合并核算。'],
  ['切号损耗','同一 Key、同一会话切入 Plus 时，比较首次请求实际缓存与预计可复用量。优先参考下一条同号命中率超过 50% 的请求，否则参考前一次。复用缺口乘以缓存和普通输入的单价差及倍率。间隔超过 30 分钟按 '+pct(data.config.weight)+' 折算。'],
  ['数据范围','回本统计按配置的主管理员和 '+esc(data.config.model)+' 模型的 Responses 会话记录计算。分组消耗与预测根据请求时的分组归集，账号列表按当前分组筛选。所有金额均为估算的使用价值。']
 ]
 modal('计算说明',sections.map(([label,body],i)=>'<details class="disclosure" '+(i?'':'open')+'><summary>'+label+'</summary><p>'+body+'</p></details>').join(''),{glyph:'goal',meta:'时间均为北京时间，记账金额以美元表示'})
}
$('add').onclick=async()=>{
 const b=$('add')
 b.disabled=true
 try{
  while(busy)await new Promise(resolve=>setTimeout(resolve,100))
  if(await refresh(true,true)&&!$('modal').open)edit([],true)
 }finally{b.disabled=false}
}
$('edit').onclick=()=>edit([])
$('close').onclick=()=>$('modal').close()
$('list').onclick=e=>{
 const button=e.target.closest('[data-edit]'),row=e.target.closest('[data-info]')
 if(button)edit([Number(button.dataset.edit)])
 else if(row)info(Number(row.dataset.info))
}
$('refresh').onclick=$('retry').onclick=()=>refresh(true)
$('period').onclick=e=>{
 if(!e.target.dataset.p)return
 pinned=null;period=Number(e.target.dataset.p)
 for(const btn of $('period').children)btn.classList.toggle('selected',btn===e.target)
 chart()
}
function setTab(t){tab=t;document.querySelectorAll('[data-t]').forEach(b=>b.classList.toggle('chosen',b.dataset.t===tab));listing()}
$('tabs').onclick=e=>{if(e.target.dataset.t)setTab(e.target.dataset.t)}
for(const k of ['scope','search','order'])$(k).oninput=listing
$('csv').onclick=()=>{
 const rows=exportRows.map(row=>row.map(x=>'"'+String(typeof x==='number'&& !Number.isInteger(x)?x.toFixed(6):x??'').replaceAll('"','""')+'"').join(','))
 const href=URL.createObjectURL(new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a');a.href=href;a.download='plus-'+tab+'-'+data.ts+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(href),2000)
}
window.addEventListener('storage',e=>{if(!e.key||e.key==='auth_token'){session++;gate('正在检查登录状态…','');refresh(true)}})
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true)})
setInterval(()=>refresh(),30000)
refresh()

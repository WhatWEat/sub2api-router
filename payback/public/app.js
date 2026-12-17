import {RATE,setRate,calculate,totals,allocate} from './math.js'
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
 for(const id of ['stats','peak','plot','projection','legend','body','list'])$(id).replaceChildren()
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
  data=incoming;setRate(data.config.rate);book=calculate(data)
  $('gate').hidden=true;document.querySelector('main').hidden=false
  $('dot').className='';$('stamp').textContent=date(data.ts,true)+' 更新 · 每 30 秒同步'
  render()
  return true
 }catch{
  if(!data)gate('数据暂不可用','请稍后重试。')
  else{$('dot').className='stale';$('stamp').textContent='更新失败 · 上次同步 '+date(data.ts,true)}
 }finally{busy=false}
}
function render(){
 const routes=data.routes||[]
 $('peak').hidden=!routes.length
 $('peak').innerHTML=routes.map(r=>{
  const group=r.source_id===data.config.a?'Plus-A':'Plus-C'
  const state=!r.enabled?'削峰关闭':!r.in_pro?'使用本组':r.ready_since?'Pro 接管 · 恢复观察中':'Pro 接管'
  return '<div><b>'+group+'</b>'+badge(state,!r.in_pro)+'<p class="hint">可调度 '+r.usable+' / '+r.eligible+' · 估算剩余 '+usd(r.available_usd)+' · 回切 ≥ '+usd(r.return_usd)+' 持续 '+(r.hold_seconds/60)+' 分钟</p></div>'
 }).join('')

 const {total:t,spent,roi,priced,recovered,live,removed,share,stranded,rows}=book
 const card=(title,n,small,cl='')=>'<article class="panel metric"><div>'+title+'</div><strong class="'+cl+'">'+n+'</strong><p>'+small+'</p></article>'
 $('stats').innerHTML=card('累计有效用量',usd(t.net),'折合回收 '+yuan(t.recovered)+' · 记账 '+usd(t.gross))+
 card('切号损耗 · 估算',usd(t.loss),yuan(t.loss/RATE)+' · 占记账 '+pct(t.gross?t.loss/t.gross:0),'loss')+
 card('实际投入',priced.length?yuan(spent):'待录入','已录入 '+priced.length+' / '+rows.length+' 个 · 含已删除')+
 card('已录入账号回本率',pct(roi),priced.length?'回收 '+yuan(recovered)+' · '+(recovered>=spent?'超出 ':'还差 ')+yuan(Math.abs(recovered-spent)):'录入成本后自动计算','gain')
 const missing=removed.filter(a=>a.cost===null).length, known=live.filter(a=>a.cost!==null).length
 $('projection').innerHTML='<h2>已删除账号的成本分摊</h2><strong>'+(!removed.length||removed.length>missing?yuan(share):'待录入')+' <span class="sum">/ 在用账号</span></strong><p class="hint">'+(missing===removed.length&&missing?'录入已删除账号的成本后计算':('未收回 '+yuan(stranded)))+' · '+live.length+' 个账号均摊</p>'+
 line('已删除 '+removed.length+' 个',missing?'<button class="editcost" id="deletedEdit">'+missing+' 个待录入 ›</button>':'已全部核算')+
 line('已录入的在用账号中已回本',known?'<b>'+live.filter(a=>a.done).length+' / '+known+'</b>':'待录入')+
 '<p class="hint">¥1 投入目标为 $'+RATE+' 有效用量。<br>已删除账号保留原进度，分摊不重复计入总投入。</p>'
 if($('deletedEdit'))$('deletedEdit').onclick=()=>edit(removed.filter(a=>a.cost==null).map(a=>a.uid))
 chart();listing()
}
function chart(){
 const step=period===24?3600:86400
 const floor=t=>Math.floor((t+28800)/step)*step-28800
 const slots=Array.from({length:period},(_,k)=>floor(data.ts)-(period-1-k)*step)
 const list=slots.map(hr=>totals(data.buckets.filter(b=>floor(b.hr)===hr)))
 const peak=Math.max(1,...list.map(b=>b.gross))
 const unit=10**Math.floor(Math.log10(peak/4))
 const max=Math.ceil(peak/4/unit)*4*unit
 const total=totals(list)
 $('legend').innerHTML='<span><i></i>有效 '+usd(total.net)+'</span><span><i></i>损耗 '+usd(total.loss)+'</span><span>记账 '+usd(total.gross)+'</span>'
 $('plot').innerHTML=Array.from({length:5},(_,i)=>'<div class="tick" style="bottom:'+25*i+'%"><span>$'+Number((max*i/4).toFixed(2))+'</span></div>').join('')+
 '<div class="bars">'+list.map((b,j)=>{
  const text=date(slots[j])
  const label=period===7?text.slice(0,5):text.slice(6,8)
  const title=(period===7?text.slice(0,5):text)+' · '+b.requests+' 次'
  return '<div tabindex="0" class="barcol"><div class="tip" style="'+(j<period/2?'left:0':'right:0')+'">'+title+'<br>有效 '+usd(b.net)+'<br>损耗 '+usd(b.loss)+'</div><i style="height:'+b.loss*100/max+'%"></i><b style="height:'+b.net*100/max+'%"></b>'+(period===7||j%(innerWidth<650?4:3)===0?'<span>'+label+'</span>':'')+'</div>'
 }).join('')+'</div>'
}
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
 const cols=accounts?['账号 / 任务组','原始投入','分摊成本','折合回收','回本进度','切号损耗','5h / 7d 已用','详情']:['时间','请求组','切换路径','上下文','命中率','首条费用','损耗估算','折合损耗']
 exportRows=[accounts?['账号','任务组','状态','原始投入 CNY','分摊 CNY','回收 CNY','有效 USD','损耗 USD','损耗 CNY','回本进度','未收回 CNY','5h','7d','请求数','切号次数']:cols]
 const head='<thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead>'
 $('list').innerHTML=!rows.length?'<div class="empty">没有符合条件的记录</div>':'<table class="'+(accounts?'acct':'events')+'">'+head+'<tbody>'+rows.map(a=>{
  let cells
  if(accounts){
   exportRows.push([ids(a),section(a),status(a),a.cost,a.share,a.recovered,a.net,a.loss,a.loss/RATE,pct(a.progress),a.left,a.h5,a.d7,a.requests,a.switches])
   cells=['<b>'+ids(a)+'</b>'+badge(a.deleted?'已删除':a.groups.length?'Plus-'+section(a):'未进 A/C')+'<small class="textcut">'+esc(a.label)+'</small>',
    a.cost==null?'—':'<button class="detail" data-edit="'+a.uid+'">'+yuan(a.cost)+'</button>',a.deleted?'—':yuan(a.share),
    '<b>'+yuan(a.recovered)+'</b><small>'+usd(a.net)+'</small>',progress(a),
    '<span class="loss">'+usd(a.loss)+'</span><small>'+pct(a.gross?a.loss/a.gross:null)+'</small>',
    a.deleted?'—':quota(a.h5)+' / '+quota(a.d7)+'<small>'+status(a)+'</small>','<button class="detail" data-info="'+a.uid+'">明细 ›</button>']
  }else{
   cells=[date(a.ts,true),({[data.config.a]:'Plus-A',[data.config.c]:'Plus-C'})[a.gid]||'其他','#'+a.src+' → #'+a.uid,fmt(a.n,0),pct(a.n?a.c/a.n:null),usd(a.gross),usd(a.loss),yuan(a.loss/RATE)]
   exportRows.push(cells.slice())
   cells[0]+=a.gap>1800?badge('长间隔'):(!a.confirmed?badge('参考前次'):'')
  }
  return '<tr '+(accounts?'class="link" data-info="'+a.uid+'"':'')+'>'+cells.map((c,i)=>'<td data-label="'+cols[i]+'" class="'+(accounts&&i===4?'prog':'')+'">'+c+'</td>').join('')+'</tr>'
 }).join('')+'</tbody></table>'
}
function modal(title,html){
 $('modalTitle').textContent=title;$('body').innerHTML=html
 if(!$('modal').open)$('modal').showModal()
 $('modal').scrollTop=0
}
function info(uid){
 const a=book.rows.find(r=>r.uid===uid)
 if(!a)return
 const delta=a.target==null?null:a.recovered-a.target
 const changes=data.changes.filter(e=>e.uid===uid).slice(0,5)
 modal('账号 '+ids(a)+' · '+status(a),
 '<p class="textcut" style="max-width:100%">'+esc(a.label)+'</p>'+
 '<div class="estimate">'+(a.cost==null?'尚未录入成本':('回本进度 '+pct(a.progress)+' · '+(delta>=0?'已超出 ':a.deleted?'转摊给其他账号 ':'还差 ')+yuan(Math.abs(delta))))+'</div>'+
 line('原始投入',a.cost==null?'待录入':yuan(a.cost))+
 line('承担的分摊',yuan(a.share))+line('所需有效用量',a.target===null?'—':usd(a.target*RATE))+
 line('累计记账 · '+fmt(a.requests,0)+' 次',usd(a.gross))+
 line('切入 '+a.switches+' 次 · 估算损耗',usd(a.loss)+' / '+yuan(a.loss/RATE))+
 line('有效用量 / 折合回收',usd(a.net)+' / '+yuan(a.recovered))+
 line('输入缓存命中率',pct(a.tokens?a.cached/a.tokens:null))+
 line('最近一次请求',date(a.last,true))+
 (a.deleted?'<p class="hint">只分摊正的未回收差额。该账号自身不再承担其他账号的损失。</p>':
 line('5h 已用 · 重置',quota(a.h5)+' · '+date(a.hreset))+line('7d 已用 · 重置',quota(a.d7)+' · '+date(a.dreset))+
 '<p class="hint">上游快照 '+date(a.checked,true)+'，额度重置不会清除累计回本进度。</p>')+
 (a.ids.length>1?'<h3>同一上游身份合并</h3><p class="hint">同一身份只记录一份成本。以下金额已包含在累计数据中。</p>'+a.ids.map(i=>{
  const v=totals(a.list.filter(b=>b.account_id===i));return line('记录 #'+i+(a.removedIds.includes(i)?'（已删除）':'')+' · '+v.requests+' 次','有效 '+usd(v.net))
 }).join(''):'')+
 (changes.length?'<h3>最近切入</h3>'+changes.map(e=>line(date(e.ts)+' · #'+e.src+' → #'+e.uid,'损耗 '+usd(e.loss))).join(''):'')+
 '<div class="row"><button id="modify" class="primary">编辑投入</button><button id="events">查看切号记录</button></div>')
 $('modify').onclick=()=>edit([uid])
 $('events').onclick=()=>{$('modal').close();$('scope').value='all';$('search').value=String(uid);setTab('events');$('tabs').scrollIntoView()}
}
function edit(preselected,adding=false){
 const {version,costs}=data,rows=[...book.rows].sort((a,b)=>a.uid-b.uid)
 const chosen=new Set(preselected)
 const single=rows.find(a=>a.uid===preselected[0])
 const spent=rows.reduce((s,a)=>s+(costs[a.uid]??0),0)
 const money=fen=>yuan(fen/100)
 const modes=adding?'<option value="pool">合并后重新均摊</option><option value="increment">仅均摊新增金额</option>':'<option value="total">按总价覆盖</option><option value="each">每号单价</option><option value="clear">移除成本记录</option>'
 modal(adding?'追加投入':'编辑账号成本',
 '<p class="hint">'+(adding?'只填这次新花的钱。现有成本自动带入，新账号的原投入按零计算。':'修改选中账号的原始成本。如需加钱，请用首页的「追加投入」。')+'</p>'+
 '<label class="moneyTitle" for="money">'+(adding?'本次追加金额（元）':'人民币投入（元）')+'</label><div class="money"><input id="money" inputmode="decimal" placeholder="0.00" autocomplete="off"><select id="mode" aria-label="分摊方式">'+modes+'</select></div>'+
 '<div class="quick"><button data-pick="all">全部账号</button><button data-pick="live">仅在用</button><button data-pick="empty">未录成本</button><button data-pick="removed">已删除</button><button data-pick="clear">取消选择</button></div>'+
 '<details id="selection" '+(adding?'':'open')+'><summary id="chosen"></summary>'+
 '<div class="picker">'+rows.map(a=>'<label class="pick"><input type="checkbox" value="'+a.uid+'" '+(adding||chosen.has(a.uid)?'checked':'')+'><b>'+ids(a)+'</b><small>'+esc(a.label)+'</small><span>'+(a.deleted?'已删除 · ':'')+(a.cost==null?'待录入':money(costs[a.uid]))+'</span></label>').join('')+'</div></details>'+
 '<div id="preview" aria-live="polite" class="estimate"></div><p class="hint" id="replace"></p><div class="row"><span class="warn" id="msg" role="alert"></span><button id="save" class="primary">'+(adding?'确认追加':'保存成本')+'</button></div>')
 const checks=Array.from(document.querySelectorAll('.pick input'))
 if(!adding&&preselected.length===1){
  checks.find(c=>c.checked)?.scrollIntoView({block:'nearest'})
  if(single?.cost!=null)$('money').value=single.cost.toFixed(2)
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
  $('chosen').textContent='已选 '+ids.length+' 个账号 · '+fresh+' 个未录入 · '+removed+' 个已删除'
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
  try{
   const res=await fetch('./costs',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token()},body:JSON.stringify(payload)})
   if(res.status===409){msg.textContent='账号或成本已变化，请关闭后重新打开核对。';await refresh(true,true);return}
   if(!res.ok)throw Error()
   if(btn===$('save'))$('modal').close()
   while(busy)await new Promise(resolve=>setTimeout(resolve,100))
   await refresh(true)
  }catch{msg.textContent='保存结果未确认，请刷新并核对总额后再操作。'}
 }
}
$('modal').onclose=()=>{$('body').oninput=null}
$('help').onclick=()=>modal('计算说明',
 '<p><b>实际投入</b>　「追加投入」默认把已有原始成本和本次新增金额合计后重新均摊。也可只均摊新增金额，保留各号原有的成本差。金额按分结算，余分按编号从小到大分配。选择「仅在用」可保留已删除账号原价。重复导入的同一上游身份合并为一个账号。</p>'+
 '<p><b>有效用量</b> = Sub2API 记账金额 − 切号额外损耗。等价回收人民币 = 有效用量 ÷ '+RATE+'。这是你的估值标准，不代表现金收入。</p>'+
 '<p><b>分摊</b>　已删除账号的未收回差额 = 原投入 − 折合回收，最低为 0。所有差额合计后，均摊给未删除的独立 Plus，包含暂停、限额和已回本的账号。账号数量和成本变化时实时重算。</p>'+
 '<p><b>单号回本率</b> = 折合回收 ÷（原投入 + 承担的分摊）。已删除账号按自己的原投入计算。未填成本显示待录入。</p>'+
 '<p><b>整体回本率</b> = 已录入账号的合计回收 ÷ 原始投入总额。包括已删除的账号，分摊额不再计入总投入。零投入单号视为已回本，总投入为零时不计算整体比例。</p>'+
 '<p><b>切号损耗</b>　比较同一 Key、同一会话切入 Plus 后首条请求的缓存读取量，与下一条同账号请求的命中率推算值。若后者不足 50% 或不可用，参考前一条。可复用量不超过前次输入加输出。按两种输入的单价差估算，单价缺失时使用部署配置。</p>'+
 '<p>间隔超过 30 分钟按 '+pct(data.config.weight)+' 计入，长期闲置也可能使缓存失效。额度窗口和缓存失效是不同指标。最近一笔可能随后续请求修正。</p>'+
 '<p>账号进度按当前成员筛选，切号记录选择任务组时只显示通过对应分组发起的请求。加入 C 组前的其他分组记录不会算成 C 组实验。</p>'+
 '<p><b>范围</b>　配置的管理员在 Plus-A、Plus-C 中的 '+esc(data.config.model)+' Responses 请求，须有会话标识。统计从库中首条留存记录至今。走势按自然小时或自然日分桶，含当前时段。金额显示到分。</p>')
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
 period=Number(e.target.dataset.p)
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

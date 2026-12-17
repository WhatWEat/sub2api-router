// Offline Playwright fixture. No requests reach an external server.
const {chromium}=require('playwright')
const update=process.env.UPDATE_SCREENSHOTS==='1'
const assert=require('node:assert/strict')
const now=Date.parse('2026-04-08T16:48:00+08:00')/1000
const date=min=>new Date((now+60*min)*1000).toISOString()
const data={ts:now,config:{a:201,c:202,rate:10,weight:.48,model:'gpt-6.3-astra'},accounts:[],buckets:[],forecast:[],routes:[],series:[],changes:[],costs:{},version:1}
for(let i=0;i<13;i++){
 const id=i+31;const amount=[85.52,92.34,116.25,73.82,52.04,47.69,39.78,26.22,65.42,34.37,42.30,68.86,36.25][i]
 const a={uid:id,id,ids:[id],removedIds:[],label:'demo-'+id+'@example.com',h5:String([62,44,12,27,40,15,56,71,100,100,100,100,20][i]),d7:String([38,62,76,12,56,40,72,35,80,64,38,52,31][i]),hreset:date(108+i*7),dreset:date(3680+i*28),checked:date(-1),added:date(-3000),deleted:i===12,enabled:i!==12,blocked_until:i>7?date(100+i*7):null,groups:i===12?[]:[201+i%2]}
 data.accounts.push(a)
 data.buckets.push({uid:id,account_id:id,hr:Math.floor(now/3600)*3600,requests:200+i*7,cached:800000+i*12000,tokens:804000+i*12000,switches:3,gross:amount,loss:1.68+i*.29,high:4.1,last:now-i*3})
 data.costs[id]=i%3?900:1000
}
for(let j=0;j<2;j++){
 const gid=201+j
 const amounts=j?[5,8,2,13,6,3,8,4,6,10,7]:[4,12,9,10,6,5,8,14,9,6,4]
 amounts.forEach((amount,i)=>data.series.push({gid,period:'5h',slot:Math.floor(now/1800)*1800-1800*(10-i),amount,plus_amount:amount*.8}))
 const avail=data.accounts.filter(a=>a.groups.includes(gid)).reduce((sum,a)=>sum+17.77*(1-Number(a.h5)/100),0)
 data.routes.push({source_id:gid,in_pro:false,enabled:true,usable:4,eligible:6,available_usd:avail,return_usd:35,hold_seconds:300})
 const bill=amounts.reduce((s,x)=>s+x,0)
 data.forecast.push({gid,h30:j?24:28.3,h1:j?18:17.45,h3:j?13.45:15.76,h5:bill/5,bill,requests:311,waste:1.75,hits:723844,inputs:735000,switches:4,five_usd:17.77,week_usd:112.45,key_remaining:326.12,recent:31+j})
}
for(let j=0;j<3;j++)data.changes.push({uid:31,src:35,gid:201,ts:now-1400*(j+1),n:100000,c:95000,loss:.12,gross:.21,gap:5,confirmed:true})
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
 try{
 const page=await browser.newPage({viewport:{width:1344,height:992},reducedMotion:'reduce',deviceScaleFactor:1.5})
 const errors=[]
 page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
 page.setDefaultTimeout(3500)
 await page.addInitScript(()=>localStorage.setItem('auth_token','demo'))
 await page.route('**/*',async r=>{
  const file=new URL(r.request().url()).pathname.split('/').pop()||'index.html'
  if(file==='data')return r.fulfill({json:data})
  if(!['index.html','style.css','math.js','app.js'].includes(file))return r.abort()
  return r.fulfill({path:process.cwd()+'/payback/public/'+file})
 })
 await page.goto('https://demo.example.com/payback/')
 await page.waitForSelector('.quotaCell')
 assert.equal(await page.locator('tr[data-info="31"] time').first().innerText(),'1时48分')
 assert.equal(await page.locator('tr[data-info="43"] time').count(),0)
 assert.equal(await page.locator('tr[data-info="31"] time').last().innerText(),'2天13时')
 if(update)await page.screenshot({path:'docs/images/overview.png',scale:'css'})
 for(const [name,selector] of [['account','tr[data-info="31"] .detail[data-info]'],['forecast','.poolC'],['cost','#add'],['help','#help'],['split','#projection']]){
  await page.click(selector)
  if(name==='cost')await page.fill('#money','15.50')
  if(update&&['account','forecast'].includes(name))await page.locator('#modal').screenshot({path:'docs/images/'+name+'.png'})
  console.log(name,await page.locator('#body').evaluate(x=>[x.clientWidth,x.scrollWidth,x.clientHeight,x.scrollHeight]))
  await page.keyboard.press('Escape')
 }
 data.accounts[0].label='reallylong'.repeat(12)+'@example.com'
 await page.click('#refresh')
 await page.waitForTimeout(120)
 for(const width of [390,320,768,1080]){
  await page.setViewportSize({width,height:width<500?740:820});await page.waitForTimeout(180)
  if(width===390){
   assert.equal(await page.locator('tr[data-info="31"] time').count(),2)
  }
  for(const selector of ['tr[data-info="31"] button[data-info]', '.poolA', '#add', '#edit','#help','#projection','tr[data-info="43"] button[data-info]']){
   await page.click(selector)
   if(selector==='#add')await page.fill('#money','12')
   if(selector==='#edit')assert.equal(await page.locator('.picker').evaluate(el=>el.scrollWidth<=el.clientWidth),true)
   if(selector.includes('31')){
    assert.equal(await page.locator('#modal time').count(),2)
    assert.equal(await page.locator('#modify').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight),true)
   }
   const sizes=await page.locator('#body').evaluate(el=>[el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight])
   assert.equal(sizes[0],sizes[1],width+' '+selector+' '+sizes.join())
   await page.click('#close')
  }
 }
 await page.click('tr[data-info="31"] button[data-info]')
 await page.click('#modify')
 assert.equal(await page.inputValue('#money'),'10.00')
 await page.click('#cancelEdit')
 await page.click('tr[data-info="31"] button[data-info]')
 await page.click('#events')
 await page.waitForSelector('.events')
 assert.equal(errors.length,0)
 console.log('UI OK')
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

import assert from 'node:assert/strict'
import {allocate} from './ledger.js'
import {calculate,RATE} from './public/math.js'
const accounts=[{uid:1},{uid:2},{uid:3,deleted:true},{uid:4,deleted:true}]
const buckets=[{uid:1,gross:RATE*11,loss:RATE},{uid:3,gross:RATE*4,loss:RATE},{uid:4,gross:RATE*7,loss:0}].map(a=>({requests:1,tokens:50,cached:40,switches:1,last:0,...a}))
const book=calculate({accounts,buckets,costs:{1:800,2:1200,3:700,4:500}})
assert.equal(book.share,2)
assert.equal(book.spent,32)
assert.equal(book.recovered,20)
assert.equal(book.roi,20/32)
assert.equal(book.rows[0].done,true)
assert.equal(book.rows[1].left,14)
assert.equal(book.rows[2].left,4)
const pending=calculate({accounts,buckets,costs:{3:700}})
assert.equal(pending.share,2)
assert.equal(pending.rows[0].progress,null)
assert.equal(pending.roi,3/7)
assert.deepEqual(allocate([4,3,1],'total',1000),[[1,334],[3,333],[4,333]])
assert.deepEqual(allocate([1,3],'each',400),[[1,400],[3,400]])
assert.equal(allocate([1,1],'each',400),null)
assert.equal(allocate([1],'each',-3),null)
assert.deepEqual(allocate([1],'clear'),[[1,null]])
console.log('OK')

const prior={1:713,2:712,4:800}
assert.deepEqual(allocate([3,1,2],'pool',101,prior),[[1,509],[2,509],[3,508]])
assert.deepEqual(allocate([3,1,2],'increment',101,prior),[[1,747],[2,746],[3,33]])
assert.deepEqual(allocate([1],'pool',5,prior),[[1,718]])
assert.equal(allocate([1,2],'pool',0,prior),null)
assert.equal(allocate([1,2],'increment',-1,prior),null)
assert.equal(allocate([1,2],'pool',NaN,prior),null)
assert.equal(allocate([1],'pool',1,{1:1000000000}),null)
assert.equal(allocate([1,1],'pool',10,prior),null)
for(const mode of ['increment','pool']){
 for(const fen of [1,11,103,2000,15675]){
  const costs=Object.fromEntries(allocate([1,2,3],mode,fen,prior))
  const book=calculate({accounts,buckets,costs:{...prior,...costs}})
  assert.equal(Math.round(book.spent*100),2225+fen)
  assert.equal(book.rows[3].cost,8)
  assert.equal(book.rows[2].share,0)
 }
}
const batch=Array.from({length:8},(_,i)=>i+1)
const current=Object.fromEntries(allocate(batch,'total',8000))
const next=allocate([...batch,9,10],'pool',1003,current)
assert.equal(next.reduce((sum,[,x])=>sum+x,0),9003)
assert.equal(next.filter(([,x])=>x===901).length,3)
assert.equal(next.filter(([,x])=>x===900).length,7)
console.log('Allocation tests OK')
import {spendShare} from './public/math.js'
const grouped=[
 {period:'5h',gid:'A',amount:20,plus_amount:10},
 {period:'5h',gid:'C',amount:10,plus_amount:10},
 {period:'5h',gid:2,amount:2000,plus_amount:900},
 {period:'today',gid:'C',amount:12,plus_amount:0}]
assert.deepEqual(spendShare(grouped,'5h'),{a:20,c:10,total:30,ratioA:.667,ratioC:.333})
assert.equal(spendShare(grouped,'5h',true).ratioC,.5)
assert.equal(spendShare(grouped,'today').ratioC,1)
assert.equal(spendShare(grouped,'today',true).ratioA,null)
assert.equal(spendShare([],'all').ratioC,null)
console.log('Group spending tests OK')

import {groupTimeline,splitRatio} from './public/math.js'
const night=Date.parse('2026-12-18T00:15:00+08:00')/1000
const part=[
 {period:'5h',gid:'A',slot:night-18900,amount:5,plus_amount:5},
 {period:'5h',gid:'A',slot:night-900,amount:8,plus_amount:3},
 {period:'5h',gid:'C',slot:night-900,amount:2,plus_amount:2},
 {period:'5h',gid:2,slot:night-900,amount:123,plus_amount:123}
]
const series=groupTimeline(part,'5h',night)
assert.equal(series.slots[0].start,night-18000)
assert.equal(series.slots.length,11)
assert.equal(series.slots[0].a,5)
assert.equal(series.slots.at(-1).end,night)
assert.deepEqual(splitRatio(series.slots.at(-1).a,series.slots.at(-1).c),[.8,.2])
assert.deepEqual(splitRatio(0,0),[null,null])
assert.equal(groupTimeline(part,'5h',night,true).slots.at(-1).a,3)
assert.equal(spendShare(part,'5h').a,13)
assert.equal(groupTimeline([],'today',night).slots.length,1)
assert.equal(groupTimeline([],'7d',night).slots.length,8)
console.log('Time bucket tests OK')
import {firstGap,demandForecast} from './public/math.js'
const fixture={gid:5,requests:10,h1:12,h3:10,h5:8,bill:20,waste:1,inputs:100,hits:95,five_usd:10,week_usd:60,recent:6,key_remaining:80}
const time=mins=>new Date((night+mins*60)*1000).toISOString()
const fresh={uid:6,groups:[5],enabled:true,h5:'0',d7:'0',hreset:time(300),dreset:time(3000)}
const dry={...fresh,uid:7,h5:'100',hreset:time(30)}
const f=demandForecast([fresh,dry],fixture,night)
assert.equal(f.rate,10);assert.equal(f.high,12);assert.equal(f.lossRate,.05);assert.equal(f.hitRate,.95)
assert.equal(f.keyEnd,night+8*3600)
assert.equal(f.gap,night+7200)
assert.equal(firstGap([dry],fixture,night,10),night)
assert.equal(firstGap([{...dry,hreset:time(-15)}],fixture,night,10),night+3600)
assert.equal(firstGap([{...fresh,d7:'95'}],fixture,night,10),night+1080)
assert.equal(firstGap([{...fresh,blocked_until:time(1)}, {...fresh,deleted:true},{...fresh,groups:[7]},{...fresh,enabled:false}],fixture,night,10),night)
assert.equal(firstGap([fresh],fixture,night,1),null)
assert.equal(demandForecast([fresh],{...fixture,requests:0},night).enough,false)
console.log('Forecast tests OK')
assert.equal(demandForecast([fresh],{...fixture,h30:30},night).high,30)
assert.equal(demandForecast([fresh],{...fixture,h30:30},night).rate,10)
assert.equal(demandForecast([fresh],{...fixture,bill:null},night).lossRate,null)
import {resetIn} from './public/math.js'
assert.equal(resetIn(time(30),night),'30分')
assert.equal(resetIn(time(61),night),'1时1分')
assert.equal(resetIn(time(1440),night),'1天')
assert.equal(resetIn(time(1560),night),'1天2时')
assert.equal(resetIn(time(0),night),'待更新')
assert.equal(resetIn(time(-80),night),'待更新')
assert.equal(resetIn(time(.5),night),'不到 1 分钟')
assert.equal(resetIn(null,night),'暂无时间')
console.log('Countdown tests OK')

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

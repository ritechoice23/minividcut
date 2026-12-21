import test from 'node:test'
import assert from 'node:assert/strict'
import { editStorage, openSavedEdit, openSavedEditReport } from '../src/edit-storage.ts'
import { MAX_EDIT_ITEMS, MAX_EDIT_MEDIA, MAX_EDIT_TRACKS } from '../src/edit-doc.ts'

const v2 = { version: 2, id: 'old', name: 'Test', format: 'portrait', createdAt: 5, updatedAt: 5,
  tracks: [{id:'t1',name:'Base'},{id:'t2',name:'Layer'}],
  media: [{id:'m1',kind:'video',path:'missing.mp4',name:'missing',width:1080,height:1920,duration:10,transcript:[{start:0,end:1,text:'Hello'}]}],
  items: [
    {id:'i1',kind:'clip',track:'t1',start:0,length:3,media:'m1',sourceStart:0,effects:['slow-zoom']},
    {id:'i2',kind:'clip',track:'t1',start:3,length:2,media:'m1',sourceStart:6,effects:[],transition:{kind:'crossfade',length:0.3}},
    {id:'i3',kind:'text',track:'t2',start:1,length:2,text:'Title'}
  ]}
const open = data => openSavedEdit(JSON.stringify(data),'old')
test('v2 migrates without losing occurrence IDs, layer order, timing or missing media',()=>{
  assert.deepEqual([MAX_EDIT_MEDIA,MAX_EDIT_TRACKS,MAX_EDIT_ITEMS],[60,12,2000])
  assert.deepEqual(open(open(v2)), {...v2,version:3})
  for (const bad of [{version:9},{items:[...v2.items,v2.items[0]]},{media:[]},{tracks:[]},{id:'another'}]) assert.equal(open({...v2,...bad}),null)
})
test('mutations are ordered per edit and preserve the v2 file',async()=>{
  const files = new Map([['old',JSON.stringify(v2)]])
  const io=editStorage({read:async id=>files.get(id),write:async(id,json)=>{await new Promise(r=>setTimeout(r,3));files.set(id,json)},remove:async id=>files.delete(id)})
  const doc=await io.load('old')
  await Promise.all([io.save(doc),io.save({...doc,name:'New'})])
  assert.equal((await io.load('old')).name,'New')
  assert.equal(files.get('old-v2'),JSON.stringify(v2))
  files.set('old','broken')
  await assert.rejects(io.save(doc))
  assert.equal(files.get('old'),'broken')
})
test('inspect reports skipped items without loosening strict loading',async()=>{
  const files=new Map([['old',JSON.stringify(v2)]])
  const io=editStorage({read:async id=>files.get(id),write:async(id,json)=>{files.set(id,json)},remove:async id=>files.delete(id)})
  assert.deepEqual(await io.inspect('old'),{doc:await io.load('old'),dropped:0,newer:false})
  // One overlapping duplicate item: strict load refuses, inspect counts the skip.
  const clash={...v2,items:[...v2.items,{id:'i9',kind:'clip',track:'t1',start:1,length:1,media:'m1',sourceStart:0,effects:[]}]}
  files.set('old',JSON.stringify(clash))
  assert.equal(await io.load('old'),null)
  const report=await io.inspect('old')
  assert.equal(report.dropped,1)
  assert.equal(report.doc.items.length,3)
  assert.equal(openSavedEditReport('garbage','old').doc,null)
  assert.equal(openSavedEditReport('garbage','old').dropped,0)
})

test('a file from a newer version is refused untouched and reported as newer',async()=>{
  const files=new Map([['old',JSON.stringify({...v2,version:99})]])
  const io=editStorage({read:async id=>files.get(id),write:async(id,json)=>{files.set(id,json)},remove:async id=>files.delete(id)})
  assert.equal(await io.load('old'),null)
  assert.deepEqual(await io.inspect('old'),{doc:null,dropped:0,newer:true})
  assert.equal(files.get('old'),JSON.stringify({...v2,version:99}))
})

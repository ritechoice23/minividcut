import test from 'node:test'
import assert from 'node:assert/strict'
import {newEdit,addMedia,placeMedia,addText,serializeEdit,parseEdit} from '../src/edit-doc.ts'
import {linkItems,shiftItems,trimAt,duplicateItems,selectionIds} from '../src/edit-precision.ts'
function sample(){
 const added=addMedia(newEdit({id:'p',name:'Test',now:1}),{kind:'video',duration:12,width:900,height:600,name:'source',path:'v.mp4'})
 const doc=placeMedia(added.doc,added.id,{start:0,track:'t1'}).doc
 return addText(doc,{start:1,track:'t1'},'Title').doc
}
test('linked items move as one and copies do not share the link',()=>{
 const doc=linkItems(sample(),['i1','i2'])
 const moved=shiftItems(doc,['i2'],3)
 assert.deepEqual(moved.items.map(i=>i.start),[3,4])
 const copy=duplicateItems(moved,['i1'])
 assert.deepEqual(selectionIds(copy,['i4']),['i3','i4'])
 assert.deepEqual(selectionIds(copy,['i1']),['i1','i2'])
 assert.deepEqual(parseEdit(serializeEdit(copy)),copy)
 assert.equal(shiftItems(copy,['i2'],1),copy)
 assert.equal(shiftItems(copy,['i2'],-4),copy)
})
test('trim is source aware, respects locks and prevents negative lengths',()=>{
 const doc=sample()
 const trimmed=trimAt(doc,'i1',3,'in')
 assert.equal(trimmed.items[0].sourceStart,3)
 assert.equal(trimmed.items[0].length,9)
 assert.equal(trimAt(trimmed,'i1',1,'out'),trimmed)
 trimmed.tracks[0].locked=true
 assert.equal(trimAt(trimmed,'i1',6,'out'),trimmed)
})

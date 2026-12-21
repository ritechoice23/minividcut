import test from 'node:test'
import assert from 'node:assert/strict'
import {newEdit,addMedia,placeMedia,addText,serializeEdit,parseEdit} from '../src/edit-doc.ts'
import {linkItems,shiftItems,trimAt,resizeItem,duplicateItems,selectionIds} from '../src/edit-precision.ts'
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
test('edge resize shortens and extends within the source',()=>{
 const doc=sample() // clip i1: 0..12 of a 12s source; text i2 at 1
 const headIn=trimAt(doc,'i1',4,'in')
 const extended=resizeItem(headIn,'i1','in',1)
 assert.equal(extended.items[0].start,1)
 assert.equal(extended.items[0].sourceStart,1)
 assert.equal(extended.items[0].length,11)
 // Cannot extend past the start of the source.
 assert.equal(resizeItem(extended,'i1','in',-5).items[0].start,0)
 assert.equal(resizeItem(extended,'i1','in',-5).items[0].sourceStart,0)
 // Tail extension stops at the media end (12s), never beyond.
 const grown=resizeItem(doc,'i1','out',99)
 assert.equal(grown.items[0].length,12)
 // Shortening either edge delegates to trim semantics.
 assert.equal(resizeItem(doc,'i1','out',5).items[0].length,5)
 assert.equal(resizeItem(doc,'i1','in',5).items[0].sourceStart,5)
 // Result always round-trips through the saved format.
 assert.deepEqual(parseEdit(serializeEdit(grown)),grown)
})

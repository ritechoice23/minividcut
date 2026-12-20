import assert from 'node:assert/strict'
import test from 'node:test'
import {newEdit,addMedia,addText,placeMedia,serializeEdit,parseEdit,editDuration} from '../src/edit-doc.ts'
import {commitStep,emptyHistory,stepBack} from '../src/edit-history.ts'
import {toolDraft} from '../src/edit-tools.ts'
import {bRoll} from '../src/edit-sequence.ts'
import {renderSpec} from '../src/edit-render.ts'
import {draftCopy} from '../src/edit-styles.ts'

function sample(){
 const transcript=Array.from({length:120},(_,i)=>({start:10*i,end:10*i+10,text:'Mountain lake scenery number '+i+'!'}))
 const raw=newEdit({name:'Long interview',id:'long',now:0})
 const video=addMedia(raw,{kind:'video',duration:1200,name:'interview',path:'interview.mp4',width:1920,height:1080,transcript})
 const clip=placeMedia(video.doc,video.id,{start:0,track:'t1'}).doc
 const music=addMedia(clip,{kind:'audio',duration:90,name:'score',path:'sound.wav',width:0,height:0})
 return addMedia(music.doc,{kind:'image',name:'Mountain.jpg',duration:1,path:'mountain.jpg',width:1920,height:1080}).doc
}
test('B-roll adds a visual layer without replacing the source or shortening the timeline',()=>{
 const doc=sample()
 const draft=bRoll(doc)
 assert.equal(editDuration(draft),1200)
 assert.equal(draft.items.length,2)
 assert.equal(draft.items[0],doc.items[0])
 assert.equal(draft.items[1].media,doc.media[2].id)
 assert.notEqual(draft.items[1].track,doc.items[0].track)
 assert.equal(doc.items.length,1)
 assert.deepEqual(parseEdit(serializeEdit(draft)),draft)
 assert.equal(renderSpec(draft).sounds.length,1)
})
test('B-roll leaves the timeline alone when no unused asset matches',()=>{
 const doc=sample()
 const bare={...doc,media:doc.media.slice(0,2)}
 assert.equal(bRoll(bare),bare)
 const used=bRoll(doc)
 assert.equal(bRoll(used),used)
})
test('a styled timeline copy can be edited by hand, reopened and undone',()=>{
 const doc=sample()
 const copy=draftCopy(bRoll(doc),'Interview','copy',77)
 const title=addText(copy,{track:'t1',start:0},'A lake at first light')
 const step=commitStep(emptyHistory(),copy,title.doc)
 assert.ok(step&&!('refused' in step))
 const reopened=parseEdit(serializeEdit(step.doc))
 assert.deepEqual(reopened,step.doc)
 assert.deepEqual(stepBack(step.history,reopened).doc,copy)
 assert.equal(doc.items.length,1)
})

test('portrait reframing preserves the full timeline and does not extract highlights',()=>{
 const doc={...sample(),format:'landscape'}
 const portrait=toolDraft(doc,'Reframe for social',null)
 assert.equal(portrait.format,'portrait')
 assert.deepEqual(portrait.items,doc.items)
 assert.equal(editDuration(portrait),1200)
 assert.equal(portrait.id,doc.id)
})

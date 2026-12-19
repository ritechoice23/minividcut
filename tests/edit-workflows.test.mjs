import assert from 'node:assert/strict'
import test from 'node:test'
import {newEdit,addMedia,addText,placeMedia,serializeEdit,parseEdit,editDuration} from '../src/edit-doc.ts'
import {commitStep,emptyHistory,stepBack} from '../src/edit-history.ts'
import {shortRequest,localHighlights,assembleShort} from '../src/edit-sequence.ts'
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
test('build a one minute portrait copy from 20 minutes of speech with B-roll and ducking',()=>{
 const doc=sample(),source=doc.media[0]
 const request='Turn this 20-minute interview into a 60-second vertical short with voice cleanup, music, captions and B-roll'
 assert.equal(shortRequest(request).limit,60)
 const picks=localHighlights(source.transcript,60)
 const {draft}=assembleShort(doc,source,picks,request)
 const copy=draftCopy(draft,'Short','short',77)
 assert.equal(editDuration(copy),60)
 assert.equal(editDuration(doc),1200)
 assert.equal(copy.items.filter(i=>i.kind==='clip').length,6)
 assert.equal(copy.items[0].props.caption,'Highlight')
 assert.ok(copy.items.some(i=>i.kind==='image'))
 assert.deepEqual(parseEdit(serializeEdit(copy)),copy)
 const {frames,sounds,width,height}=renderSpec(copy)
 assert.deepEqual([frames,width,height],[1800,1080,1920])
 assert.ok(sounds.find(s=>s.path==='sound.wav').duck.length)
})
test('do not trust invented timestamps, duplicates or overlapping excerpts',()=>{
 const doc=sample(),source=doc.media[0]
 assert.throws(()=>assembleShort(doc,source,[{start:4,end:99},{start:0,end:2000}],'short'))
 const {draft}=assembleShort(doc,source,[{start:0,end:10},{start:0,end:10},{start:0,end:30}],'short')
 assert.equal(editDuration(draft),10)
})

test('a generated short can be edited by hand, saved, reopened and undone', () => {
 const doc=sample(),source=doc.media[0]
 const request='Make a 60-second vertical short with captions and music'
 const {draft}=assembleShort(doc,source,localHighlights(source.transcript,60),request)
 const short=draftCopy(draft,'Short','short',77)

 // Every generated layer is an ordinary item, so an ordinary edit reaches it.
 const title=addText(short,{track:'t1',start:0},'A lake at first light')
 assert.ok(title,'no room for a title on the generated timeline')
 const withTitle=title.doc
 assert.equal(withTitle.items.filter(i=>i.kind==='text').length,1)

 // One history step, taken against the generated copy.
 const step=commitStep(emptyHistory(),short,withTitle)
 assert.ok(step&&!('refused' in step),'the manual change was refused')

 // It survives a save and a reopen unchanged.
 const reopened=parseEdit(serializeEdit(step.doc))
 assert.deepEqual(reopened,step.doc)

 // And one undo puts the generated short back exactly as it was.
 const back=stepBack(step.history,reopened)
 assert.deepEqual(back.doc,short)
 assert.equal(editDuration(back.doc),60)
 assert.equal(editDuration(doc),1200,'the 20-minute source was changed')
})

test('each step of a combined request is reported, including the ones that could not run', () => {
 const bare=newEdit({name:'Silent',id:'silent',now:0})
 const added=addMedia(bare,{kind:'video',duration:120,name:'drone',path:'drone.mp4',width:1920,height:1080,
   transcript:[{start:0,end:8,text:'A clear morning over the ridge.'},{start:8,end:16,text:'The light moves down the valley!'}]})
 const doc=placeMedia(added.doc,added.id,{start:0,track:'t1'}).doc
 const picks=localHighlights(doc.media[0].transcript,30)
 const {note}=assembleShort(doc,doc.media[0],picks,'60-second short with music and b-roll')
 // Nothing is invented: the steps that had no material to work with say so.
 assert.match(note,/excerpts/)
 assert.match(note,/No backing audio available/)
 assert.match(note,/No matching unused B-roll/)
})

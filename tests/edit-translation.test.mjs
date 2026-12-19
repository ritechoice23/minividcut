import test from 'node:test'
import assert from 'node:assert/strict'
import {translatedCues,withTranslation} from '../src/edit-translation.ts'
import {newEdit,addMedia,placeMedia,trackWords,parseEdit,serializeEdit} from '../src/edit-doc.ts'

const original=[{start:0,end:1,text:'Hi'},{start:1,end:2,text:'Everyone'}]
const reply=[{op:'fix',line:1,text:'tout le monde'},{op:'fix',line:0,text:'Bonjour'}]
test('validated translation follows line IDs and keeps the original voice transcript',()=>{
 const d=addMedia(newEdit({id:'voice',now:0,name:'Take'}),{kind:'audio',duration:4,path:'voice.wav',name:'Voice',width:0,height:0,transcript:original})
 const doc=placeMedia(d.doc,d.id,{track:'t1',start:2}).doc
 const result=withTranslation(doc,d.id,'French',translatedCues(original,JSON.stringify({ops:reply})))
 const reopened=parseEdit(serializeEdit(result))
 assert.deepEqual(reopened.media[0].transcript,original)
 assert.equal(trackWords(reopened,'t1')[0].text,'Bonjour')
 assert.equal(trackWords(reopened,'t1')[0].start,2)
 assert.equal(trackWords(doc,'t1')[0].text,'Hi')
 for(const ops of [[],reply.slice(0,1),[reply[1],reply[1]],[{...reply[1],op:'cut'},reply[0]],[{...reply[1],line:99},reply[0]]])assert.throws(()=>translatedCues(original,JSON.stringify({ops})))
})

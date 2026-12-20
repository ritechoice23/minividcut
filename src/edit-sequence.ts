import {addTrack,isClip,mediaById,type EditDocument,type Item} from './edit-doc.ts'

function keywords(text:string){
 return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[]).filter(w=>!['this','that','with','there','they','from','your','have','about','just','like','then','will','what','when','would','which','into','their'].includes(w)))
}

export function bRoll(doc:EditDocument){
 const base=doc.items.filter(isClip)
 const unused=doc.media.filter(m=>m.kind!=='audio'&&!doc.items.some(i=>'media' in i&&i.media===m.id))
 const layer=addTrack(doc)
 if(!layer)return doc
 const overlays:Item[]=[]
 for(const clip of base){
   const source=mediaById(doc,clip.media)!
   const speech=source.transcript.filter(c=>c.start<clip.sourceStart+clip.length*(clip.props?.rate??1)&&c.end>clip.sourceStart)
   for(const cue of speech){
     const words=keywords(cue.text)
     const index=unused.findIndex(m=>[...keywords(m.name.replace(/\.[^.]+$/,'')+' '+m.transcript.slice(0,4).map(c=>c.text).join(' '))].some(w=>words.has(w)))
     if(index<0)continue
     const at=clip.start+Math.max(0,(cue.start-clip.sourceStart)/(clip.props?.rate??1))
     const m=unused[index]
     const length=Math.min(3,clip.start+clip.length-at,m.kind==='image'?3:m.duration)
     if(length<.6||overlays.some(i=>at<i.start+i.length&&at+length>i.start))continue
     const id='i'+(Math.max(0,...doc.items.map(i=>Number(i.id.slice(1))))+overlays.length+1)
     const common={id,media:m.id,start:at,length,track:layer.id,effects:[],props:{muted:true}}
     overlays.push(m.kind==='image'?{...common,kind:'image'}:{...common,kind:'clip',sourceStart:0})
     unused.splice(index,1)
     break
   }
   if(!unused.length||overlays.length>=30)break
 }
 return overlays.length&&doc.items.length+overlays.length<=2000?{...layer.doc,items:[...doc.items,...overlays]}:doc
}

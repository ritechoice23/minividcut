import {sourceEnd,timelineAt} from './edit-time.ts'
import {addTrack,isClip,mediaById,type ClipItem,type EditDocument,type Item,type Media} from './edit-doc.ts'

function keywords(text:string){
 return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[]).filter(w=>!['this','that','with','there','they','from','your','have','about','just','like','then','will','what','when','would','which','into','their'].includes(w)))
}

/** Footage and pictures that are not on the timeline yet. */
export const unusedPictures=(doc:EditDocument)=>doc.media.filter(m=>m.kind!=='audio'&&!doc.items.some(i=>'media' in i&&i.media===m.id))

export type SpokenLine={clip:ClipItem;start:number;text:string}
/** Every caption line heard on the timeline, with the clip it is heard in. */
export function spokenLines(doc:EditDocument):SpokenLine[]{
 return doc.items.filter(isClip).flatMap(clip=>mediaById(doc,clip.media)!.transcript.filter(c=>c.start<sourceEnd(clip)&&c.end>clip.sourceStart).map(c=>({clip,start:c.start,text:c.text})))
}

/** A line and the part of an unused file that looks like what it says. */
export type Pairing={line:SpokenLine;media:string;from:number;to:number}

/** Lays unused footage over what is said: first what looks like a line, then what is named after one. */
export function bRoll(doc:EditDocument,pairings:readonly Pairing[]=[]){
 const unused=unusedPictures(doc)
 const layer=addTrack(doc)
 if(!layer)return doc
 const overlays:Item[]=[]
 const lay=({clip,start}:SpokenLine,m:Media,from=0,most=m.kind==='image'?3:m.duration)=>{
   const at=Math.max(clip.start,timelineAt(clip,start))
   const length=Math.min(3,clip.start+clip.length-at,most)
   if(overlays.length>=30||length<.6||overlays.some(i=>at<i.start+i.length&&at+length>i.start))return false
   const id='i'+(Math.max(0,...doc.items.map(i=>Number(i.id.slice(1))))+overlays.length+1)
   const common={id,media:m.id,start:at,length,track:layer.id,effects:[],props:{muted:true}}
   overlays.push(m.kind==='image'?{...common,kind:'image'}:{...common,kind:'clip',sourceStart:from})
   unused.splice(unused.indexOf(m),1)
   return true
 }
 for(const {line,media,from,to} of pairings){
   const m=unused.find(entry=>entry.id===media)
   if(m)lay(line,m,from,m.kind==='image'?3:to-from)
 }
 const filled=new Set<string>()
 for(const line of spokenLines(doc)){
   if(!unused.length)break
   if(filled.has(line.clip.id))continue
   const words=keywords(line.text)
   const m=unused.find(m=>[...keywords(m.name.replace(/\.[^.]+$/,'')+' '+m.transcript.slice(0,4).map(c=>c.text).join(' '))].some(w=>words.has(w)))
   // One of these for each clip is enough.
   if(m&&lay(line,m))filled.add(line.clip.id)
 }
 return overlays.length&&doc.items.length+overlays.length<=2000?{...layer.doc,items:[...doc.items,...overlays]}:doc
}

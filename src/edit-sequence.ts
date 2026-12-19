import {addTrack,editDuration,isClip,isTimed,mediaById,newEdit,type EditDocument,type Item,type Media} from './edit-doc.ts'
import {styleDraft,styleGroups,type Recipe} from './edit-styles.ts'
import {applyChanges,tightenChanges} from './edit-ai.ts'
import type {CaptionCue} from './captions'

export type Selection={start:number;end:number;reason?:string;score?:number}
export function shortRequest(request:string){
 const duration=request.match(/\b(\d{1,3})[ -]?(seconds?|secs?|s|minutes?|mins?)\b/ig)?.at(-1)
 const time=duration?parseInt(duration,10)*(/m/i.test(duration)?60:1):60
 return {limit:Math.max(5,Math.min(600,time)),vertical:/vertical|portrait|9:16|reels?|shorts?/i.test(request),captions:/caption|subtitle/i.test(request),clean:/clean|noise|enhance|improve.*voice/i.test(request),tighten:/tighten|filler|silence|pause/i.test(request),music:/beat|music|soundtrack/i.test(request),broll:/b[ -]?roll|cutaway/i.test(request)}
}

function keywords(text:string){
 return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)??[]).filter(w=>!['this','that','with','there','they','from','your','have','about','just','like','then','will','what','when','would','which','into','their'].includes(w)))
}

export function localHighlights(cues:CaptionCue[],limit:number){
 const ranges:Selection[]=[]
 for(let n=0;n<cues.length;){
  const start=cues[n].start
  let end=start,text=''
  while(n<cues.length&&cues[n].end-start<=Math.min(18,limit)){
    const c=cues[n++];end=c.end;text+=' '+c.text
    if(end-start>=4&&/[.!?…]$/.test(c.text.trim()))break
  }
  if(end===start){n++;continue}
  if(end-start>=1)ranges.push({start,end,score:keywords(text).size/Math.sqrt(end-start)+(/[!?]/.test(text)?1:0)})
 }
 return ranges.sort((a,b)=>(b.score??0)-(a.score??0))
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

export function assembleShort(doc:EditDocument,media:Media,picks:Selection[],request:string,recipe?:Recipe){
 const intent=shortRequest(request)
 const skipped:string[]=[]
 const chosen:Selection[]=[]
 let duration=0
 for(const pick of picks){
   if(!Number.isFinite(pick.start)||!Number.isFinite(pick.end)||pick.start<0||pick.end>media.duration||pick.end-pick.start<.2)continue
   if(!media.transcript.some(c=>c.start===pick.start)||!media.transcript.some(c=>c.end===pick.end))continue
   if(duration+pick.end-pick.start>intent.limit+.001||chosen.some(s=>s.start<pick.end&&s.end>pick.start))continue
   chosen.push(pick);duration+=pick.end-pick.start
   if(chosen.length===30)break
 }
 if(!chosen.length)throw Error('No complete excerpt fits this duration.')
 const ordered=[chosen[0],...chosen.slice(1).sort((a,b)=>a.start-b.start)]
 const draft:EditDocument={...newEdit({id:doc.id,name:doc.name,now:doc.createdAt}),media:doc.media,format:intent.vertical?'portrait':doc.format}
 let start=0
 for(const [n,span] of ordered.entries()){
   const length=span.end-span.start
   draft.items.push({id:'i'+(n+1),track:'t1',kind:'clip',start,length,sourceStart:span.start,media:media.id,effects:[],props:{caption:intent.captions?'Highlight':'Off',enhance:intent.clean}})
   start+=length
 }
 let next=draft
 if(intent.tighten){
   const tightened=applyChanges(next,tightenChanges(next))
   if(editDuration(tightened)>0)next=tightened
 }
 if(intent.music){
   const m=doc.media.find(m=>m.kind==='audio'&&!m.transcript.length)
   if(m){
     const length=Math.min(m.duration,editDuration(next))
     next={...next,items:[...next.items,{id:'i'+(1+Math.max(...next.items.map(i=>+i.id.slice(1)))),kind:'audio',media:m.id,sourceStart:0,start:0,track:'t1',length,props:{gain:-8,duck:true,fadeOut:Math.min(2,length)}}]}
   }else skipped.push('No backing audio available')
 }
 if(recipe)next=styleDraft(next,recipe,styleGroups(next,recipe).filter(g=>g!=='Pacing'))
 if(intent.broll){
   const over=bRoll(next)
   if(next===over)skipped.push('No matching unused B-roll')
   next=over
 }
 return {draft:next,note:[ordered.length+' excerpts',...skipped].join(' · ')}
}

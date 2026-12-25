import {sourceAt} from './edit-time.ts'
import {type EditDocument, type ClipItem, isVisual, isTimed, mediaById,trackWords} from './edit-doc.ts'
import {position} from './edit-properties.ts'
import type {Keys} from './edit-keys.ts'
import {recipes,type Recipe} from './edit-styles.ts'

export const WIDTH=96, HEIGHT=54, FRAME=WIDTH*HEIGHT*3
function difference(a:Uint8Array,b:Uint8Array) {
  let total=0
  for(let i=0;i<FRAME;i+=3)total+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])
  return total/FRAME
}
export function analyzeShots(bytes:Uint8Array,seconds:number){
  if(bytes.length<2*FRAME||bytes.length%FRAME!==0||!Number.isFinite(seconds)||seconds<=0)throw Error('Invalid sample sequence')
  const count=bytes.length/FRAME
  const cuts:number[]=[]
  let warm=0,brightness=0,saturation=0
  for(let n=0;n<count;n++){
    const frame=bytes.subarray(n*FRAME,(n+1)*FRAME)
    if(n&&difference(frame,bytes.subarray((n-1)*FRAME,n*FRAME))>44)cuts.push(seconds*n/count)
    for(let j=0;j<FRAME;j+=3){
      const r=frame[j],g=frame[j+1],b=frame[j+2]
      warm+=r-b;brightness+=(r+g+b)/3;saturation+=Math.max(r,g,b)-Math.min(r,g,b)
    }
  }
  const pixels=bytes.length/3
  return {cuts, warmth:warm/pixels,brightness:brightness/pixels,saturation:saturation/pixels,shot:seconds/(cuts.length+1)}
}

export function referenceRecipe(stats:ReturnType<typeof analyzeShots>,name:string):Recipe{
  const recipe=stats.shot<2.5?recipes[4]:stats.shot>7?recipes[5]:recipes[0]
  const filter=stats.saturation<12?'Noir':stats.warmth>14?'Golden hour':stats.warmth< -12?'Nordic':stats.brightness>165?'Airy':'Faded film'
  return {...recipe,name:name.trim().slice(0,60)||'Reference',category:'Saved',filter,shot:Math.round(Math.max(.5,Math.min(30,stats.shot))*10)/10}
}

// Track a small textured patch around the user's anchor. Stop on cuts,
// featureless regions or ambiguous matches rather than inventing a trajectory.
export function trackAnchor(bytes:Uint8Array,seconds:number,x:number,y:number){
  let cx=Math.round(x*WIDTH),cy=Math.round(y*HEIGHT)
  const inside=(u:number,v:number)=>u>=4&&u<WIDTH-4&&v>=4&&v<HEIGHT-4
  if(!inside(cx,cy))throw Error('Choose a point farther from the edge.')
  const path=[{at:0,x,y}]
  const anchor=bytes.subarray(0,FRAME)
  const read=(frame:Uint8Array,u:number,v:number)=>frame[3*(u+WIDTH*v)+1]
  const ax=cx,ay=cy
  for(let n=1;n<bytes.length/FRAME;n++){
    const frame=bytes.subarray(n*FRAME,(n+1)*FRAME)
    if(difference(frame,bytes.subarray((n-1)*FRAME,n*FRAME))>44)break
    let best=Infinity,second=Infinity,bx=cx,by=cy
    for(let v=cy-6;v<=cy+6;v++)for(let u=cx-8;u<=cx+8;u++){
      if(!inside(u,v))continue
      let score=0
      for(let j=-4;j<=4;j++)for(let i=-4;i<=4;i++)score+=Math.abs(read(frame,u+i,v+j)-read(anchor,ax+i,ay+j))
      if(score<best){second=best;best=score;bx=u;by=v}else second=Math.min(second,score)
    }
    if(best>81*36||second-best<50)break
    cx=bx;cy=by
    path.push({at:n*seconds*FRAME/bytes.length,x:cx/WIDTH,y:cy/HEIGHT})
  }
  return path
}
export function framing(doc:EditDocument,clip:ClipItem){
 const m=mediaById(doc,clip.media)!
 const ratio=(m.width/m.height)/(doc.format==='landscape'?16/9:9/16)
 return {w:Math.max(1,ratio),h:Math.max(1,1/ratio)}
}
export function centerFace(doc:EditDocument,clip:ClipItem,face:{x:number;y:number}){
 const {w,h}=framing(doc,clip)
 const offset=(fraction:number,size:number)=>Math.max(-100,Math.min(100,Math.max((1-size)*50,Math.min((size-1)*50,(.5-fraction)*100*size))))
 return {x:offset(face.x,w),y:offset(face.y,h)}
}
export function trackOverlay(doc:EditDocument,clip:ClipItem,id:string,bytes:Uint8Array,seconds:number):Keys{
 const target=doc.items.find(i=>i.id===id)!
 const p=position(target.props??{},0)
 const {w,h}=framing(doc,clip)
 const path=trackAnchor(bytes,seconds,.5+p.x/(100*w),.5+p.y/(100*h))
 if(path.length<2)throw Error('Could not follow that point. Try a more distinct object.')
 const inside=(v:number)=>Math.max(-100,Math.min(100,v))
 return {...target.props?.keys,x:path.map(({at,x})=>({at,v:inside((x-.5)*100*w)})),y:path.map(({at,y})=>({at,v:inside((y-.5)*100*h)}))}
}

export function detectBeats(peaks:readonly number[],duration:number){
 const dt=duration/peaks.length
 if(!(dt>0&&dt<=.12))return []
 const candidates:number[]=[]
 let last=-Infinity
 for(let i=2;i<peaks.length-1;i++){
   const t=i*dt
   if(peaks[i]>90&&peaks[i]-Math.min(peaks[i-1],peaks[i-2])>50&&peaks[i]>=peaks[i+1]&&t-last>.25){
     candidates.push(t);last=t
   }
 }
 if(candidates.length<4)return []
 const gaps=candidates.slice(1).map((t,j)=>t-candidates[j]).sort((a,b)=>a-b)
 const median=gaps[Math.floor(gaps.length/2)]
 return median<=1.3&&gaps.filter(g=>Math.abs(g-median)<Math.max(.08,dt*1.5)).length>=gaps.length*.55?candidates:[]
}

// Shift adjacent seams while preserving duration and the music track.
export function alignCuts(doc:EditDocument,beats:number[]){
 const items=doc.items.map(i=>({...i}))
 for(const track of doc.tracks){
  if(track.locked)continue
  const words=trackWords(doc,track.id)
  const shots=items.filter(isVisual).filter(i=>i.track===track.id).sort((a,b)=>a.start-b.start)
  for(let n=1;n<shots.length;n++){
    const a=shots[n-1],b=shots[n]
    if(Math.abs(a.start+a.length-b.start)>.001)continue
    const at=beats.reduce((best,t)=>Math.abs(t-b.start)<Math.abs(best-b.start)?t:best,Infinity)
    const delta=at-b.start
    if(Math.abs(delta)>.26||a.length+delta<.25||b.length-delta<.25||words.some(w=>w.start<at&&w.end>at))continue
    if(isTimed(a)&&sourceAt(a,a.start+a.length+delta)>mediaById(doc,a.media)!.duration)continue
    if(isTimed(b)&&(b.props?.speeds?.length||sourceAt(b,b.start+delta)<0))continue
    if(isTimed(b))b.sourceStart=sourceAt(b,b.start+delta)
    a.length+=delta;b.length-=delta;b.start=at
  }
 }
 return {...doc,items}
}

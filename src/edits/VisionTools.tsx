import { shownAt } from '../edit-motion'
import { useEffect, useRef, useState } from 'react'
import { mediaById, type ClipItem, type EditDocument, type Item } from '../edit-doc'
import { Footage } from '../edit-reader'
import { syncPictures, releasePictures, type Pictures } from '../edit-export'
import { textureSource, cameraShift, projection, type Point, type Track, matchPatch, settle } from '../edit-vision'
import type { Props } from '../edit-properties'
import { Choice } from '../ui/controls'

export function VisionTools({doc,item,update}:{doc:EditDocument;item:Item;update:(patch:Props)=>void}) {
  const clips=doc.items.filter((c):c is ClipItem=>c.kind==='clip' && c.start<=item.start && c.start+c.length>=item.start+item.length-1e-6)
  const [id,pick]=useState('')
  const [open,toggle]=useState(false)
  const clip=item.kind==='clip'?item:clips.find(c=>c.id===id)??clips.at(-1)
  const media=clip&&mediaById(doc,clip.media)
  if(!clip||!media||!media.width||!media.height) return <p className="edit-hint">Pinning needs a video under the entire graphic.</p>
  return <details onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>{item===clip?'Steady the footage or remove an object':'Pin graphic to a moving point'}</summary>
    {open&&<>
    {item!==clip && clips.length>1 && <Choice label="Track video" value={clip.id} options={clips.map(c=>({value:c.id,label:mediaById(doc,c.media)?.name??c.id}))} onChange={pick}/>}
    <Tracker key={clip.id} {...{doc,item,clip,update}} aspect={media.width/media.height}/>
    </>}
  </details>
}

function Tracker({doc,item,clip,aspect,update}:{doc:EditDocument;item:Item;clip:ClipItem;aspect:number;update:(patch:Props)=>void}){
  const canvas=useRef<HTMLCanvasElement>(null)
  const [point,setPoint]=useState(item.props?.repair??{x:50,y:50,size:8})
  const [corners,setCorners]=useState<Point[]>([])
  const [mode,setMode]=useState('point')
  const [donor,setDonor]=useState(item.props?.repair?.donor)
  const [anchor,setAnchor]=useState<{x:number;y:number}>()
  const [message,say]=useState(''), [ready,setReady]=useState(false), [progress,setProgress]=useState(0)
  const job=useRef<AbortController|null>(null)
  const width=aspect>1?320:Math.round(320*aspect),height=aspect>1?Math.round(320/aspect):320
  const stabilize=item===clip
  const sampleTexture=()=>{
    const ctx=canvas.current?.getContext('2d')
    if(!ctx||donor)return donor
    const w=Math.ceil(width*point.size/100),h=Math.ceil(height*point.size/100)
    const x=Math.max(0,Math.min(width-w,Math.round(width*point.x/100-w/2)))
    const y=Math.max(0,Math.min(height-h,Math.round(height*point.y/100-h/2)))
    return textureSource(ctx,x,y,w,h)
  }
  async function read(signal:AbortSignal,track:boolean){
    const pool:Pictures=new Map(), footage=new Footage()
    const sample=document.createElement('canvas')
    sample.width=width;sample.height=height
    const ctx=sample.getContext('2d',{willReadFrequently:true})!
    ctx.imageSmoothingQuality='high'
    const only={...doc,items:[clip]}
    const steps=track?Math.min(1999,Math.ceil(item.length*15)):0
    let previous:Uint8Array|undefined
    let x=Math.round(point.x*width/100),y=Math.round(point.y*height/100)
    const begin={x,y}, off={x:point.x*width/100-x,y:point.y*height/100-y}
    let first:Uint8Array|undefined
    const automatic=mode==='camera', removal=mode==='object', surface=mode==='surface'
    const samples:Track=[]
    const placed=corners.map(p=>({x:Math.round(p.x),y:Math.round(p.y)}))
    let quad=placed
    let second=mode==='point'?anchor:undefined
    // The time a frame has in its file, which is a little before the time it was asked for.
    const plain=!clip.props?.reverse&&!clip.props?.freeze&&!clip.props?.speeds
    const timeOf=(frame:object,at:number)=>plain&&'timestamp' in frame&&typeof frame.timestamp==='number'
      ?Math.min(at,Math.max(0,(frame.timestamp/1e6-clip.sourceStart)/(clip.props?.rate??1)+clip.start-item.start)):at
    const initial=second&&{direction:Math.atan2(second.y-y,second.x-x),distance:Math.hypot(second.x-x,second.y-y)}
    const points:{x:number;y:number;at:number;rotation:number;scale:number}[]=[]
    try{
      if(track&&item.length*15>1999)throw Error('Tracking follows about two minutes at a time. Split the clip first.')
      if(automatic&&(clip.props?.keys?.scale||clip.props?.rotation||clip.props?.keys?.rotation))throw Error('Clear rotation and scale keys before steadying automatically.')
      if(track&&initial&&initial.distance<16) throw Error('Choose two points farther apart.')
      for(let i=0;i<=steps;i++){
        const asked=steps?item.length*i/steps:0
        const frame=(await syncPictures(pool,only,item.start+Math.min(asked,item.length-.001),signal,footage,15)).get(clip.id)
        signal.throwIfAborted()
        if(!frame) throw Error('The source frame is unavailable.')
        const at=timeOf(frame,asked)
        if(points.length&&at<=points[points.length-1].at) continue
        ctx.drawImage(frame,0,0,width,height)
        if(!track){
          canvas.current?.getContext('2d')?.drawImage(sample,0,0)
          setReady(true);return
        }
        const rgba=ctx.getImageData(0,0,width,height).data
        const gray=new Uint8Array(width*height)
        for(let j=0;j<gray.length;j++) gray[j]=(rgba[4*j]+2*rgba[4*j+1]+rgba[4*j+2])/4
        if(surface){
          if(previous)quad=quad.map(p=>matchPatch(previous!,gray,width,height,p.x,p.y))
          const frameRatio=doc.format==='landscape'?16/9:9/16
          const ratio=aspect/frameRatio
          const pose=shownAt(doc,clip,item.start+at).item.props
          const fit=pose?.fit?Math.min:Math.max
          const zoom=(pose?.scale??100)/100
          const angle=(pose?.rotation??0)*Math.PI/180
          const begun=first??=gray
          const exact=quad.map((p,i)=>{
            const q=settle(begun,gray,width,height,placed[i],p)??p
            return {x:q.x+corners[i].x-placed[i].x,y:q.y+corners[i].y-placed[i].y}
          })
          const mapped=exact.map(p=>{
            const x=(p.x/width-.5)*zoom*fit(1,ratio)
            const y=(p.y/height-.5)*zoom*fit(1,1/ratio)
            return {
              x:.5+(pose?.x??0)/100+x*Math.cos(angle)-y*Math.sin(angle)/frameRatio,
              y:.5+(pose?.y??0)/100+y*Math.cos(angle)+x*Math.sin(angle)*frameRatio
            }
          })
          projection(mapped)
          samples.push({at,points:mapped})
          points.push({at,x:0,y:0,rotation:0,scale:100})
          previous=gray
          setProgress(Math.round(100*(i+1)/(steps+1)))
          continue
        }
        if(previous&&automatic){
          const delta=cameraShift(previous,gray,width,height)
          x+=delta.x;y+=delta.y
        }else if(previous) ({x,y}=matchPatch(previous,gray,width,height,x,y))
        if(previous&&second)second=matchPatch(previous,gray,width,height,second.x,second.y)
        first??=gray
        previous=gray
        const exact=automatic?{x,y}:settle(first,gray,width,height,begin,{x,y})??{x,y}, other=second&&anchor?settle(first,gray,width,height,anchor,second)??second:undefined
        let rotation=item.props?.rotation??0, scale=item.props?.scale??100
        if(other&&initial){
          const angle=Math.atan2(other.y-exact.y,other.x-exact.x)-initial.direction
          rotation+=Math.atan2(Math.sin(angle),Math.cos(angle))*180/Math.PI
          scale*=Math.hypot(other.x-exact.x,other.y-exact.y)/initial.distance
          if(Math.abs(rotation)>180||scale<5||scale>400)throw Error('The tracked surface moved beyond the available rotation or scale.')
        }
        points.push({x:100*(exact.x+off.x)/width-50,y:100*(exact.y+off.y)/height-50,at,rotation,scale})
        setProgress(Math.round(100*(i+1)/(steps+1)))
      }
      signal.throwIfAborted()
      if(surface){update({surface:samples});return}
      if(removal){
        update({repair:{x:point.x,y:point.y,size:point.size,donor:sampleTexture(),track:points.map(p=>({at:p.at,points:[{x:p.x+50,y:p.y+50}]}))}})
        return
      }
      const ratio=aspect/(doc.format==='landscape'?16/9:9/16)
      const scale=clip.props?.scale??100
      const channel=(axis:'x'|'y')=>points.map((p,i)=>{
        const window=points.slice(Math.max(0,i-5),i+6)
        const value=stabilize?window.reduce((v,t)=>v+t[axis],0)/window.length-p[axis]:p[axis]
        const factor=(!automatic&&clip.props?.fit?Math.min:Math.max)(1,axis==='x'?ratio:1/ratio)
        const v=(clip.props?.[axis]??0)+value*factor*scale/100
        if(Math.abs(v)>100) throw Error('The tracked point left the frame.')
        return {at:p.at,v}
      })
      const keys:NonNullable<Props['keys']>={...item.props?.keys,x:channel('x'),y:channel('y')}
      if(automatic){
        const margin=Math.max(...keys.x.concat(keys.y).map(key=>Math.abs(Number(key.v))))*100/scale
        if(margin>=35)throw Error('Too much motion to crop this shot. Split it into shorter clips.')
        const required=Math.max(scale,Math.ceil(100/(1-2*margin/100)))
        for(const key of [...keys.x,...keys.y])key.v=Number(key.v)*required/scale
        if([...keys.x,...keys.y].some(key=>Math.abs(Number(key.v))>100))throw Error('Move the shot closer to the middle before steadying it.')
        update({keys,scale:required,fit:false})
        return
      }
      if(anchor){
        keys.scale=points.map(({at,scale})=>({at,v:scale}))
        keys.rotation=points.map(({at,rotation})=>({at,v:rotation}))
      }
      update({keys})
    }catch(error){if(!signal.aborted)say(error instanceof Error?error.message:String(error))}
    finally{releasePictures(pool);footage.close();if(!signal.aborted)setProgress(0)}
  }
  useEffect(()=>{
    const control=new AbortController()
    setReady(false);setProgress(0);say('')
    void read(control.signal,false)
    return ()=>{control.abort();job.current?.abort()}
  },[doc,item,clip])
  const locked=item.props?.path||item.props?.follow||item.props?.keys?.x||item.props?.keys?.y||(anchor&&(item.props?.keys?.scale||item.props?.keys?.rotation))
  return <>
    {!!progress&&<button className="button small outline" onClick={()=>{job.current?.abort();setProgress(0)}}>Stop tracking</button>}
    <fieldset disabled={!!progress} style={{border:0,padding:0,minWidth:0}}>
    <Choice label="Tracking" value={mode} onChange={value=>{setMode(value);setAnchor(undefined);setCorners([]);say('')}} options={[
      {value:'point',label:'Track a detail'},
      ...(stabilize?[{value:'camera',label:'Steady automatically and crop'},{value:'object',label:'Remove moving object'}]:[{value:'surface',label:'Four-corner pin'}])
    ]}/>
    <p className="edit-hint">{mode==='surface'?'Click four details clockwise from the top left. The full graphic frame maps to these corners.':mode==='camera'?'Measures motion across the shot and crops exposed edges.':'Click a high-contrast detail in the first frame.'}</p>
    {stabilize&&mode==='point'&&<p className="edit-hint">After steadying, raise Scale until the edges no longer show.</p>}
    {!stabilize&&mode==='point'&&<p className="edit-hint">Shift-click a second detail on the same surface to follow its rotation and scale.</p>}
    <div style={{position:'relative',width:'fit-content',maxWidth:'100%',margin:'auto'}}>
      <canvas ref={canvas} width={width} height={height} style={{display:'block',maxHeight:210,maxWidth:'100%',cursor:'crosshair'}} onClick={e=>{
        const r=e.currentTarget.getBoundingClientRect()
        if(progress)return
        if(mode==='surface'){
          setCorners([...(corners.length===4?[]:corners),{x:width*(e.clientX-r.left)/r.width,y:height*(e.clientY-r.top)/r.height}])
          return
        }
        if(stabilize&&e.shiftKey){
          setDonor({x:100*(e.clientX-r.left)/r.width,y:100*(e.clientY-r.top)/r.height})
          return
        }
        if(!stabilize&&e.shiftKey){
          setAnchor({x:Math.round(width*(e.clientX-r.left)/r.width),y:Math.round(height*(e.clientY-r.top)/r.height)})
          return
        }
        setPoint({...point,x:100*(e.clientX-r.left)/r.width,y:100*(e.clientY-r.top)/r.height})
      }}/>
      {anchor&&<span style={{position:'absolute',pointerEvents:'none',border:'2px solid white',left:100*anchor.x/width+'%',top:100*anchor.y/height+'%',width:10,height:10,transform:'translate(-50%,-50%)'}}/>}
      {mode==='surface'&&corners.map((c,i)=><b key={i} style={{position:'absolute',pointerEvents:'none',left:100*c.x/width+'%',top:100*c.y/height+'%',background:'black',color:'white',transform:'translate(-50%,-50%)'}}>{i+1}</b>)}
      {donor&&<span style={{position:'absolute',pointerEvents:'none',left:donor.x+'%',top:donor.y+'%',width:point.size+'%',height:point.size+'%',border:'1px dashed white',transform:'translate(-50%,-50%)'}}/>}
      <span hidden={mode==='camera'||mode==='surface'} style={{position:'absolute',pointerEvents:'none',border:'1px solid var(--lime)',boxShadow:'0 0 0 1px black',left:point.x+'%',top:point.y+'%',width:point.size+'%',height:point.size+'%',transform:'translate(-50%,-50%)'}}/>
    </div>
    {anchor&&<button className="text-button" onClick={()=>setAnchor(undefined)}>Clear second point</button>}
    {item.props?.surface&&<button className="text-button" onClick={()=>update({surface:undefined})}>Clear surface pin</button>}
    {locked&&mode!=='object'?<p className="edit-hint">Clear conflicting keyframes, paths and following before tracking.</p>:
    <button className="button small outline" disabled={!ready||(mode==='surface'&&corners.length!==4)} onClick={()=>{say('');job.current=new AbortController();setProgress(1);void read(job.current.signal,true)}}>{progress?progress+'%':mode==='surface'?'Track four corners':mode==='object'?'Track and remove':mode==='camera'?'Steady and crop':stabilize?'Steady the footage':'Pin graphic to point'}</button>}
    {stabilize&&mode!=='camera'&&<>
      <label className="studio-choice">Patch size<input type="range" min="2" max="30" value={point.size} onChange={e=>setPoint({...point,size:+e.target.value})}/></label>
      {mode!=='object'&&<button className="button outline small" disabled={!ready} onClick={()=>update({repair:{x:point.x,y:point.y,size:point.size,donor:sampleTexture()}})}>Remove object</button>}
      {item.props?.repair&&<button className="button outline small" onClick={()=>update({repair:undefined})}>Clear patch</button>}
      <p className="edit-hint">The patch looks for matching texture nearby. Shift-click a clean area to choose your own sample.</p>
      {donor&&<button className="text-button" onClick={()=>setDonor(undefined)}>Find texture automatically</button>}
    </>}
    {message&&<p role="alert">{message}</p>}
  </fieldset></>
}

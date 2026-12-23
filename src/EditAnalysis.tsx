import { Choice, Slider } from './ui/controls'
import {useEffect,useRef,useState} from 'react'
import {Channel,invoke,isTauri} from '@tauri-apps/api/core'
import {open,save} from '@tauri-apps/plugin-dialog'
import {alignCuts,analyzeShots,centerFace,detectBeats,referenceRecipe,trackOverlay} from './edit-analysis'
import {isClip,mediaById,topVisualAt,trackCaptions,type Item,type EditDocument} from './edit-doc'
import {type Recipe} from './edit-styles'
import {setProps} from './edit-render'
import type {InspectorTab} from './edit-workspace'
import {filters} from './edit-properties'
import {Sparkles} from 'lucide-react'
import {cacheKey,cached} from './edit-cache'
import {toAss,toSrt} from './subtitles'

import {presets as saved,presetKey as storage} from './edit-director'
/** Measures a video the person likes and makes a style of it. With a `title` it is also the head of its panel, and the saved styles are listed by that panel. */
export function ReferenceStyle({preview,onDraft}:{preview?:(r:Recipe)=>void;/** Takes what was measured to the style maker instead of the small form here. */onDraft?:(r:Recipe,found:string)=>void}){
 const [list,setList]=useState(saved)
 const [draft,setDraft]=useState<Recipe>()
 const [status,note]=useState('')
 const [busy,setBusy]=useState(false)
 const read=async()=>{
   if(!isTauri()){note('Choose a local reference in the desktop app.');return}
   setBusy(true)
   try{
    const path=await open({multiple:false,title:'Choose a reference video',filters:[{name:'Video',extensions:['mp4','webm','mov','mkv']}]})
    if(!path)return
    note('Analyzing cuts and color locally…')
    const info=await invoke<{duration:number;bytes:number;modified:number}>('probe_media',{path})
    const seconds=Math.min(90,info.duration)
    const stats=await cached(localStorage,cacheKey('shots',{...info,path:String(path)},{start:0,seconds}),async()=>{
      const bytes=await invoke<ArrayBuffer>('edit_samples',{path,start:0,seconds,count:Math.min(180,Math.ceil(seconds*4))})
      return analyzeShots(new Uint8Array(bytes),seconds)
    })
    const found=stats.cuts.length+' likely cuts in '+seconds.toFixed(1)+' seconds. Timing and color are estimates. Titles, captions and transitions start from a style with that pace.'
    const recipe=referenceRecipe(stats,'My style '+(list.length+1))
    if(onDraft){note('');onDraft(recipe,found);return}
    setDraft(recipe)
    note(found)
   }catch(e){note(String(e))}finally{setBusy(false)}
 }
 const start=<button disabled={busy} className="button small outline" title="Measures the cuts and color of a video you like, on this computer" onClick={()=>void read()}><Sparkles size={14}/><span className="reference-verb">Copy from a video</span></button>
 return <div className="reference-editor">
  {start}
  {status&&<p className="edit-hint">{status}</p>}
  {draft&&<>
    <input aria-label="Style name" maxLength={60} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/>
    <Slider label="Shot length" shown={draft.shot+' s'} min={.5} max={30} step={.1} value={draft.shot} onChange={shot=>setDraft({...draft,shot})} />
    <Choice label="Reference grade" value={draft.filter} options={Object.keys(filters).map(f=>({value:f,label:f}))} onChange={filter=>setDraft({...draft,filter})} />
    <button className="button small outline" onClick={()=>preview?.(draft)}>Preview</button>
    <button className="button small primary" disabled={!draft.name.trim()} onClick={()=>{
       const next=[draft,...list.filter(r=>r.name!==draft.name)].slice(0,30)
       try{localStorage.setItem(storage,JSON.stringify(next));setList(next);setDraft(undefined);note('Style saved locally.')}catch{note('Unable to save the style.')}
    }}>Save style</button>
  </>}
  {!onDraft&&list.map(r=><button className="text-button" key={r.name} onClick={()=>preview?.(r)}>▶ {r.name}</button>)}
 </div>
}

export function AnalyzeItem({doc,item,tab,preview}:{doc:EditDocument;item:Item;tab:InspectorTab;preview:(d:EditDocument,name:string)=>void}){
 const [status,note]=useState('')
 const [busy,setBusy]=useState(false)
 const active=useRef(true)
 useEffect(()=>{active.current=true;return ()=>{active.current=false}},[doc,item])
 const run=async(action:string)=>{
   if(!isTauri()){note('Available in the desktop app.');return}
   setBusy(true);note('Analyzing locally…')
   try{
    let next=doc
    if(action==='Sync cuts to music'&&item.kind==='audio'){
      const m=mediaById(doc,item.media)!
      const found=await cached(localStorage,cacheKey('beats',m),async()=>{
        const peaks=await invoke<number[]>('audio_peaks',{path:m.path,duration:m.duration,count:4000})
        return detectBeats(peaks,m.duration)
      })
      const beats=found.filter(t=>t>=item.sourceStart&&t<item.sourceStart+item.length*(item.props?.rate??1)).map(t=>item.start+(t-item.sourceStart)/(item.props?.rate??1))
      if(!beats.length)throw Error('No confident beat pattern. Try another track.')
      next=alignCuts(doc,beats)
    }else if(action==='Fit music to video'&&item.kind==='audio'){
      const end=Math.max(0,...doc.items.filter(i=>i.kind==='clip'||i.kind==='image').map(i=>i.start+i.length))
      if(end-item.start<.1)throw Error('Place music before the end of the video.')
      const length=Math.min(end-item.start,(mediaById(doc,item.media)!.duration-item.sourceStart)/(item.props?.rate??1))
      if(doc.items.some(i=>i.kind==='audio'&&i.track===item.track&&i.start>item.start&&i.start<item.start+length))throw Error('Move the following audio to another track first.')
      next={...doc,items:doc.items.map(i=>i===item?{...i,length,props:{...i.props,fadeOut:Math.min(2,length/2)}}:i)}
    }else if(isClip(item)){
      const path=mediaById(doc,item.media)!.path
      const start=item.sourceStart,seconds=Math.min(90,item.length*(item.props?.rate??1))
      if(action==='Auto balance'){
        const stats=await cached(localStorage,cacheKey('shots',mediaById(doc,item.media)!,{start,seconds}),async()=>{
          const bytes=await invoke<ArrayBuffer>('edit_samples',{path,start,seconds,count:12})
          return analyzeShots(new Uint8Array(bytes),seconds)
        })
        next=setProps(doc,item.id,{brightness:Math.max(-30,Math.min(30,Math.round((125-stats.brightness)/2))),saturation:Math.max(-20,Math.min(25,Math.round(55-stats.saturation)))})
      }else{
        const face=await invoke<{x:number;y:number;seen:number;looked:number}|null>('find_speaker',{path,span:{start,end:start+seconds},jobId:crypto.randomUUID(),progress:new Channel<number>()})
        if(!face||face.seen<face.looked*.25)throw Error('No consistent face found. Position the picture manually.')
        next=setProps(doc,item.id,{...centerFace(doc,item,face),motion:[]})
      }
    }else if(item.kind==='text'){
      const clip=topVisualAt(doc,item.start)
      if(!clip||!isClip(clip))throw Error('Place this overlay over a video first.')
      const rate=clip.props?.rate??1
      const seconds=Math.min(30,item.length,clip.start+clip.length-item.start)
      const bytes=await invoke<ArrayBuffer>('edit_samples',{path:mediaById(doc,clip.media)!.path,start:clip.sourceStart+(item.start-clip.start)*rate,seconds:seconds*rate,count:Math.min(180,Math.ceil(seconds*6))})
      const motion=trackOverlay(doc,clip,item.id,new Uint8Array(bytes),seconds)
      next=setProps(doc,item.id,{motion})
    }
    if(JSON.stringify(next.items)===JSON.stringify(doc.items))throw Error('No eligible changes found.')
    if(active.current){note('');preview(next,action)}
   }catch(e){if(active.current)note(String(e))}finally{if(active.current)setBusy(false)}
 }
 const actions=item.kind==='audio'?tab==='Audio'?['Sync cuts to music','Fit music to video']:[]
  :isClip(item)?tab==='Layout'?['Center speaker']:tab==='Colors'?['Auto balance']:[]
  :item.kind==='text'&&tab==='Motion'?['Track object']:[]
 return actions.length?<div className="reference-editor"><b>Quick actions</b>
  {item.kind==='text'&&<small>Place the overlay on a distinct point at its start. Tracking stops at a cut or uncertain match.</small>}
  {actions.map(a=><button className="button outline small" key={a} disabled={busy} onClick={()=>void run(a)}><Sparkles size={14}/>{a}</button>)}
  {status&&<p className="edit-hint">{status}</p>}
 </div>:null
}


export async function exportSrt(doc:EditDocument,track:string,format:'srt'|'ass'='srt'){
 const lines=trackCaptions(doc,track)
 if(!lines.length)throw Error('Transcribe the selected track first.')
 if(!isTauri())throw Error('Use the desktop app to save subtitles.')
 const path=await save({title:'Save subtitles',defaultPath:'captions.'+format,filters:format==='ass'?[{name:'Advanced SubStation',extensions:['ass']}]:[{name:'SubRip',extensions:['srt']}]})
 if(path)await invoke('edit_subtitles',{path,text:format==='ass'?toAss(lines,doc.format==='landscape'?'landscape':'portrait'):toSrt(lines)})
}

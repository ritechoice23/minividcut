import {useState,useRef,useEffect} from 'react'
import {invoke,isTauri} from '@tauri-apps/api/core'
import {Mic,Square} from 'lucide-react'

export function EditVoice({onTake}:{onTake:(path:string)=>void}){
 const [devices,inputs]=useState<MediaDeviceInfo[]>([])
 const [device,choose]=useState('')
 const [status,note]=useState('')
 const [level,meter]=useState(0)
 const [take,keep]=useState<Blob>()
 const [recording,setRecording]=useState(false)
 const [saving,save]=useState(false)
 const session=useRef<{close:()=>void;stop:()=>void}|undefined>(undefined)
 const mounted=useRef(true)
 useEffect(()=>{
  mounted.current=true
  void navigator.mediaDevices?.enumerateDevices().then(list=>inputs(list.filter(d=>d.kind==='audioinput'))).catch(()=>{})
  return ()=>{mounted.current=false;session.current?.close()}
 },[])
 const start=async()=>{
  if(!isTauri()){note('Record a voiceover in the desktop app.');return}
  setRecording(true)
  let stream:MediaStream|undefined
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:device?{deviceId:{exact:device}}:true})
    const tracks=stream.getTracks()
    if(!mounted.current){tracks.forEach(t=>t.stop());return}
    const recorder=new MediaRecorder(stream)
    const ctx=new AudioContext()
    const analyzer=ctx.createAnalyser()
    ctx.createMediaStreamSource(stream).connect(analyzer)
    const wave=new Uint8Array(analyzer.fftSize)
    const chunks:Blob[]=[]
    let countdown=3,discard=false,elapsed=0
    note('Starting in 3…')
    const timer=window.setInterval(()=>{
      if(countdown>0){
        countdown--
        if(countdown===0){recorder.start(1000);note('Recording…')}
        else note('Starting in '+countdown+'…')
      }else{
        elapsed++;note('Recording · '+elapsed+'s')
        if(elapsed>=600)session.current?.stop()
      }
    },1000)
    const levels=window.setInterval(()=>{
      analyzer.getByteTimeDomainData(wave)
      meter(Math.max(...wave)-Math.min(...wave))
    },100)
    const cleanup=()=>{
      clearInterval(timer);clearInterval(levels);tracks.forEach(t=>t.stop())
      void ctx.close();session.current=undefined
      if(mounted.current){setRecording(false);meter(0)}
    }
    const stop=()=>{
      if(recorder.state==='recording')recorder.stop()
      else {cleanup();note('')}
    }
    session.current={close:()=>{discard=true;stop()},stop}
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
    recorder.onstop=()=>{
      cleanup()
      if(!mounted.current||discard)return
      if(chunks.length){keep(new Blob(chunks,{type:recorder.mimeType}));note('Take ready. Use it or discard it.')}
      else note('No audio captured.')
    }
    recorder.onerror=()=>{discard=true;note('Microphone stopped.');cleanup()}
    tracks.forEach(t=>t.onended=stop)
  }catch(e){stream?.getTracks().forEach(t=>t.stop());note(String(e));setRecording(false)}
 }
 const accept=async()=>{
  if(!take||saving)return
  save(true)
  try{
    const path=await invoke<string>('edit_voice',new Uint8Array(await take.arrayBuffer()))
    if(mounted.current){onTake(path);keep(undefined);note('')}
  }catch(e){note(String(e))}finally{save(false)}
 }
 return <div className="reference-editor">
   {!!devices.length&&<select aria-label="Voiceover input" disabled={recording} value={device} onChange={e=>choose(e.target.value)}>
     <option value="">Default microphone</option>
     {devices.filter(d=>d.deviceId).map((d,j)=><option key={d.deviceId} value={d.deviceId}>{d.label||'Input '+(j+1)}</option>)}
   </select>}
   {take?<div className="edit-actions">
    <button className="button primary small" disabled={saving} onClick={()=>void accept()}>Use take</button>
    <button className="button outline small" disabled={saving} onClick={()=>{keep(undefined);note('')}}>Discard</button>
   </div>:recording?<><meter max={255} value={level}/><button className="button small outline" onClick={()=>session.current?.stop()}><Square size={13}/>Stop</button></>:<button className="button small outline" onClick={()=>void start()}><Mic size={14}/>Record voiceover</button>}
   {status&&<small role="status">{status}</small>}
 </div>
}

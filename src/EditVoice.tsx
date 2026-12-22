import { Choice } from './ui/controls'
import {useState,useRef,useEffect} from 'react'
import {invoke,isTauri} from '@tauri-apps/api/core'
import {Mic,Square} from 'lucide-react'
import {microphoneMessage,openMicrophone,type Microphone} from './microphone'

export function EditVoice({onTake}:{onTake:(path:string)=>void}){
 const [devices,inputs]=useState<MediaDeviceInfo[]>([])
 const [device,choose]=useState('')
 const [status,note]=useState('')
 const [level,meter]=useState(0)
 const [take,keep]=useState<Blob>()
 const [recording,setRecording]=useState(false)
 const [saving,save]=useState(false)
 const session=useRef<Microphone|undefined>(undefined)
 const mounted=useRef(true)
 useEffect(()=>{
  mounted.current=true
  void navigator.mediaDevices?.enumerateDevices().then(list=>inputs(list.filter(d=>d.kind==='audioinput'))).catch(()=>{})
  return ()=>{mounted.current=false;session.current?.close()}
 },[])
 const start=async()=>{
  if(!isTauri()){note('Record a voiceover in the desktop app.');return}
  setRecording(true)
  let countdown=3,elapsed=0,timer=0
  try{
    const microphone=await openMicrophone({device,onLevel:meter,onEnd:({take,canceled,failed})=>{
      clearInterval(timer);session.current=undefined
      if(!mounted.current)return
      setRecording(false);meter(0)
      if(take){keep(take);note('Take ready. Use it or discard it.')}
      else note(failed?'Microphone stopped.':canceled||countdown>0?'':'No audio captured.')
    }})
    if(!mounted.current){microphone.close();return}
    session.current=microphone
    note('Starting in 3…')
    timer=window.setInterval(()=>{
      if(countdown>0){
        countdown--
        if(countdown===0){microphone.start();note('Recording…')}
        else note('Starting in '+countdown+'…')
      }else{
        elapsed++;note('Recording · '+elapsed+'s')
        if(elapsed>=600)microphone.stop()
      }
    },1000)
  }catch(e){note(microphoneMessage(e));setRecording(false)}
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
   {!!devices.length&&<Choice label="Voiceover input" disabled={recording} value={device} onChange={choose}
     options={[{value:'',label:'Default microphone'},...devices.filter(d=>d.deviceId).map((d,j)=>({value:d.deviceId,label:d.label||'Input '+(j+1)}))]} />}
   {take?<div className="edit-actions">
    <button className="button primary small" disabled={saving} onClick={()=>void accept()}>Use take</button>
    <button className="button outline small" disabled={saving} onClick={()=>{keep(undefined);note('')}}>Discard</button>
   </div>:recording?<><meter max={255} value={level}/><button className="button small outline" onClick={()=>session.current?.stop()}><Square size={13}/>Stop</button></>:<button className="button small outline" onClick={()=>void start()}><Mic size={14}/>Record voiceover</button>}
   {status&&<small role="status">{status}</small>}
 </div>
}

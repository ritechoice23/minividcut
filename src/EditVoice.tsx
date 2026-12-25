import { Choice } from './ui/controls'
import {useState,useEffect} from 'react'
import {Mic,Square} from 'lucide-react'
import {useVoiceTake} from './voice-take'

export function EditVoice({onTake}:{onTake:(path:string)=>void}){
 const [devices,inputs]=useState<MediaDeviceInfo[]>([])
 const [device,choose]=useState('')
 const {status,level,take,recording,saving,start,accept,stop,discard}=useVoiceTake()
 useEffect(()=>{void navigator.mediaDevices?.enumerateDevices().then(list=>inputs(list.filter(d=>d.kind==='audioinput'))).catch(()=>{})},[])
 return <div className="reference-editor">
   {!!devices.length&&<Choice label="Voiceover input" disabled={recording} value={device} onChange={choose}
     options={[{value:'',label:'Default microphone'},...devices.filter(d=>d.deviceId).map((d,j)=>({value:d.deviceId,label:d.label||'Input '+(j+1)}))]} />}
   {take?<div className="edit-actions">
    <button className="button primary small" disabled={saving} onClick={()=>void accept(onTake)}>Use take</button>
    <button className="button outline small" disabled={saving} onClick={discard}>Discard</button>
   </div>:recording?<><meter max={255} value={level}/><button className="button small outline" onClick={()=>stop()}><Square size={13}/>Stop</button></>:<button className="button small outline" onClick={()=>void start(device)}><Mic size={14}/>Record voiceover</button>}
   {status&&<small role="status">{status}</small>}
 </div>
}

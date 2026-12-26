import { Choice } from './ui/controls'
import {useState,useEffect} from 'react'
import {Mic,Square} from 'lucide-react'
import {useVoiceTake} from './voice-take'
import {microphones} from './microphone'

export function EditVoice({onTake}:{onTake:(path:string)=>void}){
 const [devices,inputs]=useState<{value:string;label:string}[]>([])
 const [device,choose]=useState('')
 const {status,level,take,recording,saving,start,accept,stop,discard}=useVoiceTake()
 useEffect(()=>{void microphones().then(inputs).catch(()=>{})},[])
 return <div className="reference-editor">
   {!!devices.length&&<Choice label="Voiceover input" disabled={recording} value={device} onChange={choose}
     options={[{value:'',label:'Default microphone'},...devices]} />}
   {take?<div className="edit-actions">
    <button className="button primary small" disabled={saving} onClick={()=>void accept(onTake)}>Use take</button>
    <button className="button outline small" disabled={saving} onClick={discard}>Discard</button>
   </div>:recording?<><meter max={255} value={level}/><button className="button small outline" onClick={()=>stop()}><Square size={13}/>Stop</button></>:<button className="button small outline" onClick={()=>void start(device)}><Mic size={14}/>Record voiceover</button>}
   {status&&<small role="status">{status}</small>}
 </div>
}

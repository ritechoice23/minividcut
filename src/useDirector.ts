import {useEffect,useState} from 'react'
import {changes,matchedTime,parseRequest,validate,type Pin,type Frame,type Request} from './edit-director'
import {recipes,type Recipe} from './edit-styles'
import {type EditDocument as Doc} from './edit-doc'
import {useEditPlayback} from './useEditPlayback'

type Version={draft:Doc;recipe:Recipe}
type Run={base:Doc;draft:Doc;stream?:Generator<Frame>;frame?:Frame;step:number;paused:boolean;before:boolean;versions:Version[];index:number;recipe?:Recipe;target?:number;label:string}
const message=(e:unknown)=>e instanceof Error?e.message:String(e)
export function useDirector(doc:Doc|null,fallback:Doc|null,enabled:boolean,styles:boolean,hidden:boolean){
 const [state,set]=useState<Run>()
 const [pins,lock]=useState<Pin[]>([])
 const [error,report]=useState('')
 const [batch,rotate]=useState(0)
 const [log,update]=useState<string[]>([])
 const [tab,open]=useState('Scenes')
 const [tools,toggleTools]=useState(false)
 const run=enabled&&state?.base===doc?state:undefined
 const screen=run&&!run.before?run.draft:fallback
 const playback=useEditPlayback(screen)
 const {seek,time,pause}=playback
 const add=(s:string)=>update(old=>[...old.slice(-15),s])
 useEffect(()=>{set(undefined);report('');lock([])},[doc,enabled,styles])
 useEffect(()=>{update([]);rotate(0);open('Scenes');toggleTools(false)},[doc?.id])
 useEffect(()=>{
 if(!run?.stream||run.paused||run.before||hidden)return
 // Publish only complete, validated operations. Yield between steps so playback and Stop remain responsive.
 const timer=setTimeout(()=>{
 try{
 const {value,done}=run.stream!.next()
 if(done){
 if(!run.step){report('No change was possible. Check shot lengths, speech and locks.');set(undefined)}
 else set({...run,stream:undefined})
 return
 }
 const frame=value
 set({...run,draft:frame.draft,frame,step:run.step+1})
 if(!playback.playing)seek(frame.at)
 }catch(e){set(undefined);report(message(e))}
 },run.step?Math.max(24,Math.min(260,6000/run.base.items.length)):0)
 return ()=>clearTimeout(timer)
 },[run,hidden,playback.playing,seek])
 const stop=()=>{if(run)seek(matchedTime(run.draft,run.base,time));set(undefined);report('')}
 const choose=(index:number)=>{
 if(!run||!screen||run.stream)return
 const v=run.versions[index]
 if(!v)return
 try{validate(run.draft,v.draft,pins)}catch(e){report(message(e));return}
 seek(matchedTime(screen,v.draft,time))
 report('')
 set({...run,...v,index,label:v.recipe.name,before:false,frame:undefined})
 }
 const compare=()=>{
 if(!run||!screen)return
 seek(matchedTime(screen,run.before?run.draft:run.base,time))
 set({...run,before:!run.before})
 }
 const start=(label:string,q:Request,choices:Recipe[],index?:number)=>{
 if(!doc)return
 if(!styles&&(choices.length||q.rhythmOnly))throw Error('Editing styles are disabled in settings.')
 const recipe=choices[0]
 const selected=index!==undefined?run?.versions[index]:undefined
 const initial=selected?.draft??(recipe?doc:run?.draft??doc)
 if(run&&initial!==run.draft)validate(run.draft,initial,pins)
 const versions=choices.length>1?choices.map(r=>{
 let draft=initial
 for(const frame of changes(initial,{...q,recipe:r}))draft=frame.draft
 return {recipe:r,draft}
 }):run?.versions??[]
 if(choices.length>1&&versions.every(v=>v.draft===initial))throw Error('No available style changes on this selection.')
 pause();report('');lock(q.pins);toggleTools(false);add(label)
 const common={base:doc,before:false,paused:false,step:0,versions,index:index??-1,target:q.target??run?.target}
 if(choices.length>1){
 seek(0)
 set({...common,...versions[0],index:0,label:recipe.name})
 open('Styles')
 }else if(selected&&!q.rhythmOnly&&!q.quieter&&!q.hold&&!recipe){
 set({...common,...selected,label:selected.recipe.name})
 }else{
 const look=recipe??selected?.recipe??run?.recipe
 const treatment=look&&q.pace?{...look,shot:q.pace}:look
 set({...common,draft:initial,label:treatment?.name??'Custom edit',recipe:treatment,stream:changes(initial,{...q,recipe})})
 }
 }
 const ask=(text:string,scope?:string)=>{
 if(!doc)return false
 try{
 const request=parseRequest(text,run?.draft??doc,time,scope,pins,run?.versions.map(v=>v.recipe)??[])
 if(!request){if(run||pins.length)throw Error('Keep or stop the current preview and clear locks before using other assistant tools.');return false}
 start(text,request.options,request.choices,request.index)
 }catch(e){report(message(e))}
 return true
 }
 const style=(r:Recipe,scope?:string)=>{
 try{start('Preview '+r.name,{pins,scope},[r])}catch(e){report(message(e))}
 }
 const more=(scope?:string)=>{
 const n=(batch+3)%recipes.length
 rotate(n)
 try{start('Try three more cuts',{pins,scope,target:run?.target},[...recipes,...recipes].slice(n,n+3))}catch(e){report(message(e))}
 }
 const revisit=(draft:Doc,label:string)=>{
 if(!doc||run)return
 try{
 if(!validate(doc,draft,pins))throw Error('Already showing this revision.')
 pause();report('');set({base:doc,draft,label,before:false,step:0,versions:[],paused:false,index:-1})
 }catch(e){report(message(e))}
 }
 return {screen,playback,run,error,report,pins,lock,tab,open,tools,toggleTools,ask,style,more,choose,stop,compare,log,add,revisit,
 clear:()=>{update([]);report('');lock([]);toggleTools(false)},
 finish:()=>{set(undefined);report('');open('Scenes')},toggle:()=>{if(run)set({...run,paused:!run.paused})}}
}
export type Director=ReturnType<typeof useDirector>

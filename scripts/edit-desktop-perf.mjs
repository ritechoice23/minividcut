// Run after cargo build in src-tauri. The debug app opens a disposable WebView2
// profile on its configured development port. Do not run a dev server alongside it.
import { build } from 'vite'
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'

async function measure(dir, phase) {
  const {invoke}=await import('@tauri-apps/api/core')
  const D=await import('/src/edit-doc.ts')
  const {exportEdit}=await import('/src/edit-export.ts')
  const {FrameReader}=await import('/src/edit-reader.ts')
  const path=dir+'/fixture.mp4'
  await invoke('allow_asset',{path})
  const {doc,id}=D.addMedia({...D.newEdit({id:'bench',name:'bench',now:1}),format:'landscape'},
    {kind:'video',name:'fixture',path,duration:40,width:1920,height:1080})
  const clip=D.placeMedia(doc,id,{track:doc.tracks[0].id,start:0}).doc.items.at(-1)
  const settings={height:1080,fps:30}
  if(phase==='key'||phase==='reverse'){
    const items=phase==='key'
      ?[{...clip,length:4,sourceStart:1,props:{grade:{exposure:.25},chroma:{color:'#00ff00',tolerance:30,softness:20}}}]
      :[{...clip,length:2,sourceStart:1,props:{reverse:true}},{...clip,id:'held',start:2,length:1,sourceStart:1,props:{freeze:true}}]
    const start=performance.now()
    await exportEdit({...doc,name:phase,items},new AbortController().signal,()=>{},settings,dir)
    return {phase,ms:Math.round(performance.now()-start)}
  }
  const cuts=Array.from({length:150},(_,i)=>({...clip,id:'i'+i,start:i*.2,sourceStart:(i*7.3)%38,length:.2}))
  if(phase.startsWith('cuts')||phase.startsWith('serial')){
    if(phase.startsWith('serial')){
      const at=FrameReader.prototype.at
      FrameReader.prototype.at=function(t){return at.call(this,t)}
    }
    const start=performance.now()
    await exportEdit({...doc,name:phase,items:cuts},new AbortController().signal,()=>{},settings,dir)
    return {phase,ms:Math.round(performance.now()-start)}
  }
  const edit={...doc,items:[{...clip,length:4,sourceStart:1}]}
  const controller=new AbortController()
  let first
  const at=FrameReader.prototype.at
  FrameReader.prototype.at=function(t){first??=t;return at.call(this,t)}
  try{
    await exportEdit(edit,controller.signal,s=>{
      if(phase==='stop'&&s.percent>=65)controller.abort()
    },{...settings,recover:phase!=='reference'},dir)
  }catch(e){if(!controller.signal.aborted)throw e}
  if(phase==='resume'&&!(first>1))throw Error('No checkpoint replayed. First source time '+first)
  return {phase,first}
}

const dir=mkdtempSync(join(tmpdir(),'minividcut-desktop-'))
const token=randomUUID()
let server,child,phase,done
try{
  if(!process.argv.includes('compile'))execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=1920x1080:rate=30:duration=40','-f','lavfi','-i','sine=frequency=440:duration=40','-c:v','libx264','-preset','ultrafast','-g','60','-c:a','aac',join(dir,'fixture.mp4')])
  const entry=resolve('scripts/desktop-fixture.js')
  const bundle=await build({configFile:false,define:{'process.env.NODE_ENV':JSON.stringify('production')},logLevel:'error',plugins:[{
    name:'desktop-fixture',
    resolveId(id){if(id===entry)return entry},
    load(id){if(id===entry)return 'window.measure='+measure.toString()}
  }],build:{write:false,lib:{entry,name:'fixture',formats:['iife']},minify:false}})
  const code=[bundle].flat()[0].output.find(file=>file.type==='chunk').code
  server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store')
    if(req.url==='/'){
      res.setHeader('Content-Type','text/html')
      return res.end('<!doctype html><title>Export test</title><script src="/bench.js"></script>')
    }
    if(req.url==='/bench.js'){
      res.setHeader('Content-Type','text/javascript')
      const call='window.measure('+JSON.stringify(dir.replaceAll('\\','/'))+','+JSON.stringify(phase)+').then(report).catch(e=>report({error:String(e.stack||e)}))'
      return res.end('function report(result){fetch("/'+token+'",{method:"POST",body:JSON.stringify(result)})};window.onerror=m=>report({error:m});\n'+code+'\n'+call)
    }
    if(req.url==='/'+token&&req.method==='POST'){
      let body=''
      req.on('data',b=>body+=b)
      req.on('end',()=>{res.end('ok');done(JSON.parse(body))})
      return
    }
    res.writeHead(404).end()
  })
  server.listen(1420,'127.0.0.1')
  await once(server,'listening')
  const modes=process.argv.slice(2)
  if(modes.includes('compile'))modes.length=0
  for(phase of process.argv.includes('compile')?[]:modes.length?modes:['stop','resume','reference','key','reverse','serial','cuts']){
    console.log('Starting',phase)
    const result=new Promise(resolve=>{done=resolve})
    child=spawn(resolve('src-tauri/target/debug/minividcut.exe'),[],{env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:join(dir,'profile')},windowsHide:true,stdio:'inherit'})
    const exit=once(child,'exit')
    const report=await Promise.race([result,exit.then(()=>{throw Error('App exited early')}),new Promise((_,reject)=>setTimeout(()=>reject(Error('Export timed out')),300000).unref())])
    child.kill()
    await exit
    child=null
    await new Promise(resolve=>setTimeout(resolve,1500))
    if(report.error)throw Error(report.error)
    console.log(JSON.stringify(report))
    if(phase==='stop')continue
    const file=join(dir,({resume:'bench',reference:'bench 2'}[phase]??phase)+'.mp4')
    const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,nb_frames,duration','-of','json',file]))
    if(!info.streams.some(s=>s.codec_type==='audio')||!info.streams.some(s=>s.codec_type==='video'&&+s.nb_frames===({resume:120,reference:120,key:120,reverse:90}[phase]??900)))throw Error('Missing audio or frame count mismatch')
    const partner=phase==='reference'?'bench':phase.startsWith('serial')?phase.replace('serial','cuts'):phase.replace('cuts','serial')
    const before=join(dir,partner+'.mp4')
    if((phase==='reference'||partner!==phase)&&existsSync(before)){
      const audio=file=>execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-f','hash','-']).toString()
      if(audio(file)!==audio(before))throw Error('Audio parity failed')
      const log=execFileSync('ffmpeg',['-v','error','-i',file,'-i',before,'-lavfi','ssim=stats_file=-','-an','-f','null','-'],{encoding:'utf8'})
      const scores=[...log.matchAll(/All:([\d.]+)/g)].map(m=>+m[1])
      console.log('Minimum frame SSIM',Math.min(...scores))
      if(scores.length!==(phase==='reference'?120:900)||Math.min(...scores)<.95)throw Error('Visual parity failed')
    }
  }
}finally{
  child?.kill()
  await server?.close()
  try{rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:500})}
  catch{console.warn('Temporary files still open in',dir)}
}

import test from 'node:test'
import assert from 'node:assert/strict'
import {matchPatch,repair,settle} from '../src/edit-vision.ts'

test('point tracking follows a translated patch and rejects flat patches',()=>{
  const a=new Uint8Array(64*64), b=a.slice()
  assert.throws(()=>matchPatch(a,b,64,64,24,24))
  for(let y=17;y<32;y++)for(let x=17;x<32;x++){
    a[y*64+x]=b[(y+5)*64+x-3]=(x*y*37)%256
  }
  assert.deepEqual(matchPatch(a,b,64,64,24,24),{x:21,y:29})
})
test('repair fills the centre and preserves borders',()=>{
  const pixels=new Uint8ClampedArray(100).fill(84)
  pixels.fill(200,48,52)
  repair(pixels,5,5)
  assert.ok(pixels.every(v=>v===84))
})

test('a patch is found again between two pixels, and not where the picture has changed',()=>{
  const draw=shift=>Uint8Array.from({length:64*64},(_,i)=>128+50*Math.sin((i%64-shift)/3)+50*Math.cos((i/64|0)/4))
  const at=settle(draw(0),draw(1.4),64,64,{x:30,y:30},{x:32,y:30})
  assert.ok(Math.abs(at.x-31.4)<.15&&Math.abs(at.y-30)<.3,JSON.stringify(at))
  assert.equal(settle(draw(0),new Uint8Array(64*64),64,64,{x:30,y:30},{x:30,y:30}),undefined)
})

import {cameraShift,pointsAt,projection,readTrack} from '../src/edit-vision.ts'

test('four corners project exactly and reversed corners are rejected',()=>{
  const points=[{x:.1,y:.1},{x:.7,y:.2},{x:.9,y:.8},{x:.15,y:.7}]
  const m=projection(points)
  for(const [i,[x,y]] of [[0,0],[1,0],[1,1],[0,1]].entries()){
    const z=m[2]*x+m[5]*y+1
    assert.ok(Math.abs((m[0]*x+m[3]*y+m[6])/z-points[i].x)<1e-6)
    assert.ok(Math.abs((m[1]*x+m[4]*y+m[7])/z-points[i].y)<1e-6)
  }
  assert.throws(()=>projection(points.reverse()))
})
test('tracked repair interpolates within a clip and holds its final position',()=>{
  const track=readTrack([{at:0,points:[{x:20,y:60}]},{at:1,points:[{x:70,y:80}]}],1)
  assert.deepEqual(pointsAt(track,.5),[{x:45,y:70}])
  assert.deepEqual(pointsAt(track,2),track[1].points)
  assert.throws(()=>readTrack(track,4))
  assert.throws(()=>readTrack(track.reverse(),1))
})
test('auto stabilisation estimates global translation despite local occlusion',()=>{
  const w=160,h=90,a=new Uint8Array(w*h),b=a.slice()
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)a[y*w+x]=b[(y+3)*w+x-2]=(x*y*37+x*x)%256
  b.fill(0,0,w*23)
  assert.deepEqual(cameraShift(a,b,w,h),{x:-2,y:3})
})

test('texture source avoids the masked area and uses matching surroundings',async()=>{
  const {textureSource}=await import('../src/edit-vision.ts')
  const ctx={canvas:{width:100,height:100},getImageData:(_,__,w,h)=>({data:new Uint8ClampedArray(w*h*4).fill(106)})}
  const sample=textureSource(ctx,45,45,10,10)
  assert.ok(Math.abs(sample.x-50)>=10||Math.abs(sample.y-50)>=10)
})
test('tracked patches stay aligned after trimming and speed changes',async()=>{
  const {laterMotion,retimeMotion}=await import('../src/edit-motion.ts')
  const p={repair:{x:20,y:30,size:10,track:[{at:0,points:[{x:20,y:30}]},{at:2,points:[{x:80,y:30}]}]}}
  const trimmed=laterMotion(p,1,true)
  assert.equal(trimmed.repair.track[0].points[0].x,50)
  assert.equal(retimeMotion(trimmed,t=>t/2).repair.track[1].at,.5)
})

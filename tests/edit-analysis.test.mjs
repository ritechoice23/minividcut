import test from 'node:test'
import assert from 'node:assert/strict'
import {FRAME,WIDTH,trackAnchor,analyzeShots,referenceRecipe,detectBeats,alignCuts} from '../src/edit-analysis.ts'
test('reference sample yields editable values without retaining video',()=>{
 const bytes=new Uint8Array(6*FRAME)
 bytes.fill(255,3*FRAME)
 const stats=analyzeShots(bytes,6)
 assert.deepEqual(stats.cuts,[3])
 const recipe=referenceRecipe(stats,'My style')
 assert.equal(recipe.shot,3);assert.equal(recipe.filter,'Noir')
 assert.equal('bytes' in recipe,false)
 assert.throws(()=>analyzeShots(new Uint8Array(3),2))
})
test('tracker follows textured points and stops at a cut or blank frame',()=>{
 const pixels=new Uint8Array(4*FRAME)
 for(let i=0;i<3;i++)for(let y=-4;y<=4;y++)for(let x=-4;x<=4;x++)pixels[i*FRAME+3*((27+y)*WIDTH+48+i+x)+1]=((x+7)*(y+8)*31)%255
 pixels.fill(255,FRAME*3)
 const path=trackAnchor(pixels,4,.5,.5)
 assert.deepEqual(path.map(p=>p.x*WIDTH),[48,49,50])
 assert.equal(trackAnchor(new Uint8Array(2*FRAME),1,.5,.5).length,1)
})
test('detect a 120 BPM pulse and move only the matching seam',()=>{
 const beats=detectBeats(Array.from({length:800},(_,j)=>j%50===0?255:0),8)
 assert.equal(beats[0],.5)
 assert.deepEqual(detectBeats(Array(800).fill(20),8),[])
 const doc={tracks:[{id:'t1'}],items:[{kind:'image',start:0,length:1.1,track:'t1'},{kind:'image',start:1.1,length:2,track:'t1'}]}
 const next=alignCuts(doc,beats)
 assert.equal(next.items[1].start,1)
 assert.equal(next.items[1].length,2.1)
 assert.equal(doc.items[0].length,1.1)
})

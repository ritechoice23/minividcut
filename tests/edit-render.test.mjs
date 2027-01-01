import test from 'node:test'
import assert from 'node:assert/strict'
import {
  newEdit,
  addMedia,
  placeMedia,
  splitAt,
  setTransition,
  trackWords,
  serializeEdit,
  parseEdit,
  timelineToSource,
  sourceToTimeline,
} from '../src/edit-doc.ts'
import { frameLayers, renderSpec, setProps, lockedChange, mixLevel, mergeDuck, duckAmount, DUCK_FADE } from '../src/edit-render.ts'
import { position } from '../src/edit-properties.ts'
function sample() {
  const d = addMedia(newEdit({ id: 'e1', name: 'Test', now: 1 }), {
    kind: 'video',
    path: 'film.mp4',
    name: 'Film',
    duration: 10,
    width: 640,
    height: 480,
    transcript: [{ start: 2, end: 3, text: 'Lake', words: [{ start: 2, end: 3, text: 'Lake' }] }],
  })
  return placeMedia(d.doc, d.id, { track: 't1', start: 0 }).doc
}
test('frame ranges are exclusive and a transition uses both actual occurrences', () => {
  const doc = setTransition(splitAt(sample(), 'i1', 5), 'i2', { kind: 'swipe', length: 1 })
  assert.equal(frameLayers(doc, 5.5)[1].progress, 0.5)
  assert.deepEqual(
    frameLayers(doc, 5.5).map((l) => l.item.id),
    ['i1', 'i2'],
  )
  assert.deepEqual(
    frameLayers(doc, 6).map((l) => l.item.id),
    ['i2'],
  )
  assert.deepEqual(frameLayers(doc, 10), [])
  assert.equal(renderSpec(doc).frames, 300)
})
test('retiming preserves source positions, speech, and keyframes through a split', () => {
  const doc = setProps(sample(), 'i1', { rate: 2, keys: { x: [{ at: 0, v: 0 }, { at: 10, v: 60 }] } })
  assert.equal(doc.items[0].length, 5)
  assert.equal(timelineToSource(doc.items[0], 3), 6)
  assert.deepEqual(sourceToTimeline(doc, 'm1', { start: 2, end: 3 }), [{ start: 1, end: 1.5 }])
  assert.equal(trackWords(doc, 't1')[0].start, 1)
  const next = splitAt(doc, 'i1', 2.5)
  assert.equal(next.items[1].sourceStart, 5)
  assert.equal(position(next.items[1].props, 0).x, 30)
  assert.deepEqual(parseEdit(serializeEdit(next)), next)
})
test('audio fades and ducking are time scoped and locked tracks reject mutation', () => {
  const doc = sample()
  doc.tracks[0].locked = true
  const next = setProps(doc, 'i1', { fadeIn: 1, fadeOut: 1, duck: true })
  assert.equal(lockedChange(doc, next), true)
  const sound = renderSpec(next).sounds[0]
  assert.equal(mixLevel(sound, 0.5), 0.5)
  assert.ok(Math.abs(mixLevel(sound, 2.5) - 0.251189) < 1e-6)
  assert.equal(mixLevel(sound, 9.5), 0.5)
  assert.equal(mixLevel(sound, 10), 0)
})
test('invalid properties and injected filters never load', () => {
  for (const props of [{ filter: 'url(secret)' }, { rate: 0 }, { opacity: 101 }, { motion: [{ at: -1 }] }]) {
    const d = sample()
    d.items[0].props = props
    assert.equal(parseEdit(serializeEdit(d)), null)
  }
})

test('ducking fades in and out, and the level is the one the person chose', () => {
  const regions = [[2, 4]]
  assert.equal(duckAmount(regions, 1), 0)
  assert.equal(duckAmount(regions, 3), 1)
  assert.ok(Math.abs(duckAmount(regions, 2 - DUCK_FADE / 2) - 0.5) < 1e-9)
  assert.ok(Math.abs(duckAmount(regions, 4 + DUCK_FADE / 2) - 0.5) < 1e-9)
  const doc = setProps(sample(), 'i1', { duck: true, duckLevel: -6 })
  const sound = renderSpec(doc).sounds[0]
  assert.ok(Math.abs(sound.duckLevel - 10 ** (-6 / 20)) < 1e-9)
})
test('a long talk never carries more ducking regions than the renderer accepts', () => {
  const cues = Array.from({ length: 3000 }, (_, k) => [k * 1.5, k * 1.5 + 1])
  const merged = mergeDuck(cues)
  assert.ok(merged.length <= 400)
  assert.ok(merged.every(([a, b], k) => b > a && (k === 0 || a >= merged[k - 1][1])))
  assert.equal(merged[0][0], 0)
  assert.equal(merged.at(-1)[1], 2999 * 1.5 + 1)
  // Short pauses are bridged so the music does not pump between sentences.
  assert.deepEqual(mergeDuck([[0, 1], [1.3, 2], [10, 11]]), [[0, 2], [10, 11]])
})
test('edits saved with the removed blur and duration properties still open', () => {
  const d = sample()
  d.items[0].props = { blur: 3, duration: 2, opacity: 80 }
  const back = parseEdit(serializeEdit(d))
  assert.ok(back)
  assert.deepEqual(back.items[0].props, { opacity: 80 })
})
test('an export follows the size and frame rate that were chosen', () => {
  const doc = { ...sample(), format: 'landscape' }
  const base = renderSpec(doc)
  assert.deepEqual([base.width, base.height, base.fps], [1920, 1080, 30])
  const uhd = renderSpec(doc, { height: 2160, fps: 60 })
  assert.deepEqual([uhd.width, uhd.height, uhd.fps, uhd.frames], [3840, 2160, 60, 600])
  const tall = renderSpec({ ...doc, format: 'portrait' }, { height: 720, fps: 24 })
  assert.deepEqual([tall.width, tall.height, tall.frames], [720, 1280, 240])
  assert.throws(() => renderSpec(doc, { height: 999, fps: 30 }))
  assert.throws(() => renderSpec(doc, { height: 1080, fps: 45 }))
})
test('a range keeps frame precision and source cuts skip excluded footage',async()=>{
  const {sourceCuts}=await import('../src/edit-render.ts')
  const doc=splitAt(sample(),'i1',5)
  const range={start:4.5,end:6.01}
  assert.equal(renderSpec(doc,{height:1080,fps:30,range}).frames,46)
  assert.deepEqual(sourceCuts(doc,range),{source:'film.mp4',cuts:[[4.5,.5],[5,6.01-5]]})
  for(const r of [{start:1,end:0},{start:0,end:11},{start:NaN,end:1}])
    assert.throws(()=>renderSpec(doc,{height:1080,fps:30,range:r}))
  assert.throws(()=>sourceCuts(setProps(doc,'i1',{reverse:true})))
})
test('repair patch survives saving and rejects invalid coordinates',()=>{
  const patch={x:39,y:61,size:8}
  const doc=setProps(sample(),'i1',{repair:patch})
  assert.deepEqual(parseEdit(serializeEdit(doc)).items[0].props.repair,patch)
  assert.equal(parseEdit(serializeEdit(setProps(doc,'i1',{repair:{...patch,x:101}}))),null)
})

test('stream copy pairs each range with its original recording',async()=>{
  const {sourceCuts}=await import('../src/edit-render.ts')
  const doc=splitAt(sample(),'i1',5)
  doc.media.push({...doc.media[0],id:'second',path:'other.mp4'})
  doc.items[1].media='second'
  const result=sourceCuts(doc,{start:3,end:8})
  assert.deepEqual(result.paths,['film.mp4','other.mp4'])
  assert.deepEqual(result.cuts,[[3,2],[5,3]])
})
test('surface and repair tracks survive a project round trip',()=>{
  const points=[{x:0,y:0},{x:1,y:.1},{x:.8,y:.9},{x:.1,y:1}]
  const surface=[{at:0,points}]
  const repair={x:30,y:30,size:9,donor:{x:60,y:70},track:[{at:0,points:[{x:30,y:30}]}]}
  const item=parseEdit(serializeEdit(setProps(sample(),'i1',{surface,repair}))).items[0]
  assert.deepEqual(item.props.surface,surface)
  assert.deepEqual(item.props.repair,repair)
})

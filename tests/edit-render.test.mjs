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
import { frameLayers, renderSpec, setProps, lockedChange, mixLevel } from '../src/edit-render.ts'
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
  const a = { at: 0, x: 0, y: 0, scale: 100, opacity: 100, rotation: 0 }
  const doc = setProps(sample(), 'i1', { rate: 2, motion: [a, { ...a, at: 10, x: 60 }] })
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
  assert.equal(mixLevel(sound, 2.5), 0.251189)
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

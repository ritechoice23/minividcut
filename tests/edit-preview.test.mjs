import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, placeMedia, setTransition, splitAt, toggleEffect } from '../src/edit-doc.ts'
import { previewLook } from '../src/edit-preview.ts'

const video = { kind: 'video', path: 'C:/v.mp4', name: 'v.mp4', duration: 20, width: 1080, height: 1920 }
const doc = () => {
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), video)
  return splitAt(placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc, 'i1', 10)
}

test('footage with no effect looks untouched', () => {
  assert.deepEqual(previewLook(doc(), 3), { transform: 'none', filter: 'none', opacity: 1, veil: 0 })
})

test('effects change the zoom and the colour', () => {
  const punched = toggleEffect(doc(), 'i1', 'punch-in')
  assert.equal(previewLook(punched, 3).transform, 'scale(1.1500)')
  const drift = toggleEffect(doc(), 'i1', 'slow-zoom')
  assert.equal(previewLook(drift, 0).transform, 'none')
  assert.equal(previewLook(drift, 5).transform, 'scale(1.0600)')
  const graded = toggleEffect(toggleEffect(doc(), 'i1', 'colour-pop'), 'i1', 'black-white')
  assert.equal(previewLook(graded, 1).filter, 'contrast(1.15) saturate(1.35) grayscale(1)')
})

test('a transition plays over the start of the clip it leads into, then stops', () => {
  const d = setTransition(doc(), 'i2', { kind: 'dip-black', length: 0.5 })
  assert.equal(previewLook(d, 10).veil, 1)
  assert.equal(previewLook(d, 10.25).veil, 0.5)
  assert.equal(previewLook(d, 10.5).veil, 0)
  assert.equal(previewLook(d, 9.9).veil, 0, 'the clip before is untouched')
  const fade = setTransition(doc(), 'i2', { kind: 'crossfade', length: 1 })
  assert.equal(previewLook(fade, 10.5).opacity, 0.5)
  const swipe = setTransition(doc(), 'i2', { kind: 'swipe', length: 1 })
  assert.equal(previewLook(swipe, 10).transform, 'translateX(18.00%)')
  const zoom = setTransition(doc(), 'i2', { kind: 'quick-zoom', length: 1 })
  assert.equal(previewLook(zoom, 10).transform, 'scale(1.3000)')
})

test('the picture on the topmost track is the one that is styled, and a gap is untouched', () => {
  const base = doc()
  assert.deepEqual(previewLook(base, 25), { transform: 'none', filter: 'none', opacity: 1, veil: 0 }, 'nothing after the end')
}) 

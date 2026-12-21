import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, parseEdit, serializeEdit } from '../src/edit-doc.ts'
import { bezierEase, CURVE_PRESETS, position, properties, parseCurve } from '../src/edit-properties.ts'
import { hexToRgb, keyPixels } from '../src/edit-chroma.ts'
import { runAction, sceneList, timelineSummary } from '../src/edit-actions.ts'
import { splitAt } from '../src/edit-doc.ts'

function fixture() {
  let d = newEdit({ id: 'ct', name: 'Tools', now: 1 })
  const m = addMedia(d, { kind: 'video', name: 'Reel', path: 'reel.mp4', width: 640, height: 480, duration: 10 })
  return placeMedia(m.doc, m.id, { track: 't1', start: 0 }).doc
}
const ctx = (doc, time = 0, selection = []) => ({ doc, time, selection })
const clip = d => sceneList(d)[0]

test('a bezier curve eases like CSS: linear stays linear, ease-in starts slow, back overshoots', () => {
  assert.equal(bezierEase([0, 0, 1, 1], 0.5).toFixed(3), '0.500')
  assert.ok(bezierEase(CURVE_PRESETS['ease-in'], 0.25) < 0.25)
  assert.ok(bezierEase(CURVE_PRESETS['ease-out'], 0.25) > 0.25)
  assert.ok(bezierEase(CURVE_PRESETS.back, 0.7) > 1, 'goes past the end before settling')
  assert.equal(bezierEase(CURVE_PRESETS['ease-in-out'], 1), 1)
  assert.equal(bezierEase(CURVE_PRESETS['ease-in-out'], 0), 0)
  assert.equal(parseCurve([2, 0, 1, 1]), undefined)
  assert.equal(parseCurve([0.1, 0.2, 0.3]), undefined)
})

test('keyframes use the curve of the stretch they start', () => {
  const a = { at: 0, x: 0, y: 0, scale: 100, rotation: 0, opacity: 100 }
  const b = { at: 2, x: 100, y: 0, scale: 100, rotation: 0, opacity: 100 }
  assert.equal(position({ motion: [a, b] }, 1).x, 50)
  assert.ok(position({ motion: [{ ...a, curve: [0.42, 0, 1, 1] }, b] }, 1).x < 50)
  assert.equal(position({ motion: [{ ...a, curve: [0.42, 0, 1, 1] }, b] }, 5).curve, undefined, 'a held position carries no curve')
  assert.deepEqual(properties({ motion: [{ ...a, curve: [0.1, 0.2, 0.3, 0.4] }, b] }).motion[0].curve, [0.1, 0.2, 0.3, 0.4])
  assert.throws(() => properties({ motion: [{ ...a, curve: [5, 0, 0, 0] }, b] }), /Invalid keyframe/)
})

test('keyframe and curve actions animate an item and survive saving', () => {
  let d = fixture()
  d = runAction('add-keyframe', ctx(d, 0), { item: clip(d).id }).doc
  d = runAction('set-adjust', ctx(d, 4), { item: clip(d).id, property: 'x', value: 40 }).doc
  assert.equal(clip(d).props.x, 40)
  assert.throws(() => runAction('set-curve', ctx(d, 0), { item: clip(d).id, preset: 'ease-in' }), /at least two keyframes/)
  d = runAction('add-keyframe', ctx(d, 4), { item: clip(d).id }).doc
  assert.throws(() => runAction('add-keyframe', ctx(d, 4), { item: clip(d).id }), /already a keyframe/)
  d = runAction('set-curve', ctx(d, 1), { item: clip(d).id, preset: 'ease-in-out' }).doc
  assert.deepEqual(clip(d).props.motion[0].curve, [0.42, 0, 0.58, 1])
  assert.throws(() => runAction('set-curve', ctx(d, 1), { item: clip(d).id, preset: 'ease-in-out' }), /Nothing changed/)
  d = runAction('set-curve', ctx(d, 1), { item: clip(d).id, x1: 0.2, y1: 0, x2: 0.8, y2: 1 }).doc
  assert.deepEqual(clip(d).props.motion[0].curve, [0.2, 0, 0.8, 1])
  assert.throws(() => runAction('set-curve', ctx(d, 1), { item: clip(d).id, x1: 3, y1: 0, x2: 0.8, y2: 1 }), /A curve needs/)
  assert.deepEqual(parseEdit(serializeEdit(d)).items, d.items)
  const cut = splitAt(d, clip(d).id, 2)
  assert.deepEqual(sceneList(cut)[1].props.motion[0].curve, undefined, 'the new first keyframe is a held position')
  d = runAction('remove-keyframe', ctx(d, 4), { item: clip(d).id }).doc
  assert.equal(clip(d).props.motion.length, 1)
  d = runAction('remove-keyframe', ctx(d, 0), { item: clip(d).id }).doc
  assert.equal(clip(d).props.motion, undefined)
  assert.throws(() => runAction('remove-keyframe', ctx(d, 0), { item: clip(d).id }), /no keyframe/)
})

test('chroma key makes only the key colour see-through', () => {
  const green = [0, 177, 64], skin = [224, 172, 105], white = [255, 255, 255], darkGreen = [0, 90, 30]
  const data = new Uint8ClampedArray([...green, 255, ...skin, 255, ...white, 255, ...darkGreen, 255])
  keyPixels(data, hexToRgb('#00b140'), 30, 10)
  assert.equal(data[3], 0, 'the screen disappears')
  assert.equal(data[7], 255, 'skin stays')
  assert.equal(data[11], 255, 'white stays')
  assert.equal(data[15], 0, 'a shadow on the screen is keyed too')
  const none = new Uint8ClampedArray([...green, 255])
  keyPixels(none, hexToRgb('#00b140'), 0, 0)
  assert.ok(none[3] <= 255)
  const soft = new Uint8ClampedArray([60, 140, 60, 255])
  keyPixels(soft, hexToRgb('#00b140'), 30, 80)
  assert.ok(soft[3] > 0 && soft[3] < 255, 'a near colour fades instead of switching')
})

test('mask and chroma actions set, change and remove', () => {
  let d = fixture()
  d = runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'heart', size: 70, feather: 20 }).doc
  assert.deepEqual(clip(d).props.mask, { shape: 'heart', x: 0, y: 0, size: 70, rotation: 0, feather: 20, invert: false })
  d = runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'star', invert: true }).doc
  assert.deepEqual([clip(d).props.mask.shape, clip(d).props.mask.size, clip(d).props.mask.invert], ['star', 70, true], 'keeps what was not changed')
  assert.throws(() => runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'star', invert: true }), /Nothing changed/)
  assert.throws(() => runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'star', size: 900 }), /size.*5 to 200/)
  d = runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'text', text: 'HELLO' }).doc
  assert.equal(clip(d).props.mask.text, 'HELLO')
  assert.deepEqual(parseEdit(serializeEdit(d)).items, d.items)
  d = runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'none' }).doc
  assert.equal(clip(d).props.mask, undefined)
  assert.throws(() => runAction('set-mask', ctx(d), { item: clip(d).id, shape: 'none' }), /no mask/)
  d = runAction('set-chroma', ctx(d), { item: clip(d).id, color: 'green' }).doc
  assert.deepEqual(clip(d).props.chroma, { color: '#4ade80', tolerance: 30, softness: 20 })
  d = runAction('set-chroma', ctx(d), { item: clip(d).id, tolerance: 55 }).doc
  assert.equal(clip(d).props.chroma.color, '#4ade80')
  assert.equal(clip(d).props.chroma.tolerance, 55)
  assert.deepEqual(parseEdit(serializeEdit(d)).items, d.items)
  d = runAction('set-chroma', ctx(d), { item: clip(d).id, color: 'none' }).doc
  assert.equal(clip(d).props.chroma, undefined)
  assert.throws(() => properties({ mask: { shape: 'blob', x: 0, y: 0, size: 50, rotation: 0, feather: 0, invert: false } }), /Invalid item value/)
  assert.throws(() => properties({ chroma: { color: 'green', tolerance: 5, softness: 5 } }), /Invalid item value/)
})

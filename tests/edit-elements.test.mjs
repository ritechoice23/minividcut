import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, parseEdit, serializeEdit, laneOf, EDIT_VERSION } from '../src/edit-doc.ts'
import { addLayer, addShape, effectStack, gradientLine, layerFilter, polygonPoints, separateAudio, updateLayer, updateShape } from '../src/edit-elements.ts'
import { runAction, sceneList, timelineSummary } from '../src/edit-actions.ts'

function fixture(kind = 'video') {
  let d = newEdit({ id: 'els', name: 'Elements', now: 1 })
  const m = addMedia(d, { kind, name: 'Reel', path: 'reel.mp4', width: 640, height: 480, duration: 8 })
  d = placeMedia(m.doc, m.id, { track: 't1', start: 0 }).doc
  return d
}
const ctx = (doc, time = 0, selection = []) => ({ doc, time, selection })

test('shapes and layers share the overlay lane, survive saving, and never overlap', () => {
  let d = fixture()
  const a = addShape(d, 'star', { track: 't1', start: 1 })
  assert.equal(laneOf(a.doc.items.find(i => i.id === a.id)), 'text')
  const b = addShape(a.doc, 'ellipse', { track: 't1', start: 1.5 })
  const second = b.doc.items.find(i => i.id === b.id)
  assert.ok(second.start >= 4, 'moved clear of the star')
  const l = addLayer(b.doc, 'blur', { track: 't1', start: 20 }, 60)
  const loaded = parseEdit(serializeEdit(l.doc))
  assert.equal(loaded.version, EDIT_VERSION)
  assert.deepEqual(loaded.items, l.doc.items)
  assert.equal(addShape(d, 'cube', { track: 't1', start: 0 }), null)
  assert.equal(addLayer(d, 'sparkle', { track: 't1', start: 0 }), null)
})

test('older saved edits (version 3) open unchanged in the newest version', () => {
  const d = fixture()
  const old = { ...JSON.parse(serializeEdit(d)), version: 3 }
  const loaded = parseEdit(JSON.stringify(old))
  assert.equal(loaded.version, EDIT_VERSION)
  assert.deepEqual(loaded.items, d.items)
})

test('broken shapes and layers are dropped, the rest of the edit stays', () => {
  const d = addShape(fixture(), 'rectangle', { track: 't1', start: 0 }).doc
  const raw = JSON.parse(serializeEdit(d))
  raw.items.push({ id: 'i90', track: 't1', kind: 'shape', shape: 'rectangle', start: 9, length: 1, width: 10, height: 10, sides: 4, corner: 0, fill: { kind: 'solid', color: 'red' } })
  raw.items.push({ id: 'i91', track: 't1', kind: 'layer', effect: 'nope', start: 12, length: 1, amount: 5 })
  raw.items.push({ id: 'i92', track: 't1', kind: 'shape', shape: 'star', start: 14, length: 1, width: 9999, height: -4, sides: 99, corner: 0, fill: { kind: 'gradient', from: '#112233', to: '#445566', angle: 30 } })
  const loaded = parseEdit(JSON.stringify(raw))
  assert.equal(loaded.items.length, 3)
  const star = loaded.items.find(i => i.id === 'i92')
  assert.deepEqual([star.width, star.height, star.sides], [200, 1, 12])
})

test('shape and layer updates keep values in range', () => {
  const a = addShape(fixture(), 'polygon', { track: 't1', start: 0 })
  const u = updateShape(a.doc, a.id, { sides: 99, width: -3, fill: { kind: 'solid', color: '#112233' }, stroke: { color: '#ffffff', width: 4 } })
  const shape = u.items.find(i => i.id === a.id)
  assert.deepEqual([shape.sides, shape.width, shape.fill.color, shape.stroke.width], [12, 1, '#112233', 4])
  assert.equal(updateShape(u, a.id, { stroke: { color: '#ffffff', width: 0 } }).items.find(i => i.id === a.id).stroke, undefined)
  const l = addLayer(fixture(), 'dim', { track: 't1', start: 0 })
  assert.equal(updateLayer(l.doc, l.id, { amount: 400 }).items.find(i => i.id === l.id).amount, 100)
  assert.equal(updateShape(l.doc, l.id, { width: 5 }), l.doc)
})

test('geometry: polygon and star points, gradient line, layer filters', () => {
  assert.equal(polygonPoints(5, 100, 100).length, 5)
  assert.equal(polygonPoints(5, 100, 100, true).length, 10)
  assert.deepEqual(polygonPoints(4, 100, 100)[0].map(Math.round), [0, -50])
  const [x0, , x1] = gradientLine(0, 200, 100)
  assert.deepEqual([x0, x1], [-100, 100])
  assert.equal(layerFilter('blur', 100, 480), 'blur(12px)')
  assert.equal(layerFilter('dim', 0), 'brightness(1)')
  assert.match(layerFilter('invert', 50), /invert\(0.5\)/)
})

test('separating audio silences the clip and keeps its settings on the new sound', () => {
  let d = fixture()
  const clip = sceneList(d)[0]
  d = runAction('set-volume', ctx(d), { item: clip.id, db: -6 }).doc
  const out = separateAudio(d, clip.id)
  const sound = out.items.find(i => i.kind === 'audio')
  assert.equal(out.items.find(i => i.id === clip.id).props.muted, true)
  assert.equal(sound.media, clip.media)
  assert.equal(sound.props.gain, -6)
  assert.equal(separateAudio(out, clip.id), null, 'already silent')
  assert.deepEqual(parseEdit(serializeEdit(out)).items, out.items)
  const again = runAction('add-shape', ctx(out), { shape: 'rectangle' }).doc
  assert.equal(again.items.filter(i => i.kind === 'audio').length, 1)
})

test('element actions work end to end, with plain colour names', () => {
  let d = fixture()
  d = runAction('add-shape', ctx(d, 1), { shape: 'star', color: 'orange', color2: 'pink', length: 2, x: 20 }).doc
  const star = d.items.find(i => i.kind === 'shape')
  assert.equal(star.fill.kind, 'gradient')
  assert.equal(star.fill.to, '#ff7ab8')
  assert.equal(star.props.x, 20)
  d = runAction('edit-shape', ctx(d, 1, [star.id]), { color: '#00ff00', color2: 'none', outline: 'white', outlineWidth: 6, corner: 10 }).doc
  const edited = d.items.find(i => i.id === star.id)
  assert.deepEqual([edited.fill.kind, edited.stroke.width], ['solid', 6])
  assert.throws(() => runAction('edit-shape', ctx(d, 1, [star.id]), { color: 'mauve' }), /must be a colour/)
  assert.throws(() => runAction('edit-shape', ctx(d, 1, [sceneList(d)[0].id]), { color: 'red' }), /works on a shape/)
  d = runAction('add-layer', ctx(d, 5), { effect: 'blur', amount: 40, length: 1 }).doc
  const layer = d.items.find(i => i.kind === 'layer')
  assert.equal(layer.amount, 40)
  d = runAction('edit-layer', ctx(d, 5, [layer.id]), { effect: 'warm', amount: 80 }).doc
  assert.deepEqual([d.items.find(i => i.id === layer.id).effect, d.items.find(i => i.id === layer.id).amount], ['warm', 80])
  assert.throws(() => runAction('edit-layer', ctx(d, 5, [layer.id]), { amount: 80 }), /Nothing changed/)
  assert.match(timelineSummary(ctx(d)), /shape star #ff7ab8|shape star #00ff00/)
  assert.match(timelineSummary(ctx(d)), /layer warm 80%/)
  const dup = runAction('duplicate', ctx(d, 0, [star.id]), {}).doc
  assert.equal(dup.items.filter(i => i.kind === 'shape').length, 2)
})

test('overlays on the same time get their own track instead of failing', () => {
  let d = fixture()
  d = runAction('add-shape', ctx(d, 1), { shape: 'rectangle' }).doc
  d = runAction('add-shape', ctx(d, 1), { shape: 'ellipse' }).doc
  assert.equal(d.tracks.length, 2)
})

test('the effect stack can be reordered, switched off and weakened', () => {
  let d = fixture()
  const clip = sceneList(d)[0]
  for (const kind of ['glow', 'grain', 'vignette']) d = runAction('set-effect', ctx(d), { item: clip.id, kind }).doc
  d = runAction('move-effect', ctx(d), { item: clip.id, kind: 'vignette', direction: 'earlier' }).doc
  assert.deepEqual(effectStack(d.items.find(i => i.id === clip.id)).map(e => e.kind), ['glow', 'vignette', 'grain'])
  assert.throws(() => runAction('move-effect', ctx(d), { item: clip.id, kind: 'glow', direction: 'earlier' }), /already at that end/)
  d = runAction('set-effect-state', ctx(d), { item: clip.id, kind: 'grain', on: false, amount: 30 }).doc
  const grain = effectStack(d.items.find(i => i.id === clip.id)).find(e => e.kind === 'grain')
  assert.deepEqual([grain.on, grain.amount], [false, 30])
  assert.match(timelineSummary(ctx(d)), /grain\(off\)/)
  d = runAction('set-effect-state', ctx(d), { item: clip.id, kind: 'grain', on: true }).doc
  assert.equal(d.items.find(i => i.id === clip.id).props.fxOff, undefined)
  assert.deepEqual(parseEdit(serializeEdit(d)).items, d.items)
  assert.throws(() => runAction('set-effect-state', ctx(d), { item: clip.id, kind: 'leak', on: true }), /not on this picture/)
})

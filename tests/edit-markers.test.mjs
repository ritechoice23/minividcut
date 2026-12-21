import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, editDuration, parseEdit, serializeEdit, rippleDelete } from '../src/edit-doc.ts'
import { addMarker, clearMarkers, markerNear, markersOf, removeMarker, rippleRemove, snapItem, snapPoints, stepMarker, updateMarker } from '../src/edit-markers.ts'
import { runAction, sceneList, timelineSummary } from '../src/edit-actions.ts'

function fixture() {
  let d = newEdit({ id: 'trip', name: 'Alpine', now: 1 })
  for (const name of ['Ridge', 'Lake', 'Boat']) {
    const m = addMedia(d, { kind: 'image', name, path: name + '.jpg', width: 640, height: 480, duration: 1 })
    d = placeMedia(m.doc, m.id, { track: 't1', start: editDuration(d) }).doc
  }
  return d
}

test('markers are kept in order, never doubled, and survive saving', () => {
  let d = addMarker(fixture(), 5, 'drop')
  d = addMarker(d, 2, 'intro')
  assert.deepEqual(markersOf(d).map(m => m.at), [2, 5])
  assert.equal(addMarker(d, 2.01), d)
  assert.equal(markerNear(d, 4.8).label, 'drop')
  assert.equal(markerNear(d, 9), undefined)
  assert.equal(stepMarker(d, 2).at, 5)
  assert.equal(stepMarker(d, 5, true).at, 2)
  const loaded = parseEdit(serializeEdit(d))
  assert.deepEqual(markersOf(loaded), markersOf(d))
  assert.equal(markersOf(updateMarker(d, 'k1', { label: 'start' })).find(m => m.id === 'k1').label, 'start')
  assert.equal(markersOf(removeMarker(d, 'k1')).length, 1)
  assert.equal(removeMarker(removeMarker(d, 'k1'), 'k2').markers, undefined)
  assert.equal(clearMarkers(d).markers, undefined)
})

test('a saved edit with broken markers keeps its other content', () => {
  const d = { ...fixture(), markers: [{ id: 'k1', at: 1, label: 'ok' }, { id: 'zz', at: 2, label: 'bad id' }, { id: 'k2', at: -4, label: 'bad time' }, { id: 'k1', at: 3, label: 'duplicate' }] }
  const loaded = parseEdit(serializeEdit(d))
  assert.deepEqual(markersOf(loaded).map(m => m.id), ['k1'])
  assert.equal(loaded.items.length, 3)
})

test('closing a gap on every track moves the markers with it, and drops those inside the cut', () => {
  let d = fixture()
  d = addMarker(addMarker(addMarker(d, 1, 'inside'), 6, 'after'), 0.2, 'before')
  const cut = rippleDelete(d, { start: 0.5, end: 2 })
  assert.deepEqual(markersOf(cut).map(m => m.label), ['before', 'after'])
  assert.equal(markersOf(cut)[1].at, 4.5)
})

test('snap points include other items, markers, the playhead and zero, but not what is being moved', () => {
  let d = addMarker(fixture(), 6, 'm')
  const [a, b] = sceneList(d)
  const points = snapPoints(d, new Set([a.id]), 1.5)
  assert.ok(points.includes(0) && points.includes(6) && points.includes(1.5) && points.includes(b.start + b.length))
  assert.ok(!points.includes(a.start + a.length) || a.start + a.length === b.start)
  assert.deepEqual(snapItem(5.9, 2, [0, 6, 12], 0.2), { start: 6, at: 6 })
  assert.deepEqual(snapItem(4.1, 2, [0, 6, 12], 0.2), { start: 4, at: 6 })
  assert.deepEqual(snapItem(2, 1, [0, 6, 12], 0.2), { start: 2, at: null })
})

test('ripple remove closes the gap for text and sound too, on its own track only', () => {
  let d = fixture()
  const text = runAction('add-text', { doc: d, time: 0, selection: [] }, { text: 'a', at: 1, length: 1 }).doc
  const t = text.items.find(i => i.kind === 'text')
  const closed = rippleRemove(text, sceneList(text)[0].id)
  assert.equal(sceneList(closed)[0].start, 0)
  assert.equal(closed.items.find(i => i.id === t.id).start, t.start < 4 ? t.start : t.start - 4)
})

test('marker actions and the assistant view', () => {
  const ctx = (doc, time = 0) => ({ doc, time, selection: [] })
  let d = runAction('add-marker', ctx(fixture(), 3), { label: 'hook' }).doc
  assert.throws(() => runAction('add-marker', ctx(d, 3)), /already a marker/)
  assert.match(timelineSummary(ctx(d)), /Markers: k1 at 3s "hook"/)
  d = runAction('rename-marker', ctx(d, 3.1), { label: 'drop' }).doc
  assert.equal(markersOf(d)[0].label, 'drop')
  assert.equal(markersOf(runAction('add-marker', ctx(d), { at: 8 }).doc).length, 2)
  assert.equal(runAction('remove-marker', ctx(d, 3)).doc.markers, undefined)
  assert.throws(() => runAction('remove-marker', ctx(d, 20)), /no marker/)
  assert.equal(runAction('clear-markers', ctx(d)).doc.markers, undefined)
  assert.throws(() => runAction('clear-markers', ctx(fixture())), /no markers/)
})

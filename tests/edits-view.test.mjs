import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, placeMedia } from '../src/edit-doc.ts'
import { clock, fileName, mediaKindOf, message, preciseClock } from '../src/edits/edits-format.ts'
import { assistSelection, changedItemIds, nextMulti, pickedRangeOf, pickWordAt, zoomViewBy } from '../src/edits/edit-selection.ts'
import { MAX_TIMELINE_ZOOM } from '../src/timeline.ts'

test('the clocks read minutes and seconds, the transport one to the hundredth', () => {
  assert.equal(clock(0), '0:00')
  assert.equal(clock(59.6), '1:00')
  assert.equal(clock(125), '2:05')
  assert.equal(clock(-3), '0:00')
  assert.equal(preciseClock(0), '00:00.00')
  assert.equal(preciseClock(5.5), '00:05.50')
  assert.equal(preciseClock(83.257), '01:23.26')
  assert.equal(preciseClock(-1), '00:00.00')
})

test('a failure is told in words whatever was thrown', () => {
  assert.equal(message('plain'), 'plain')
  assert.equal(message(new Error('broken')), 'broken')
  assert.equal(message({ code: 1 }), 'Something went wrong.')
})

test('files are sorted into video, sound and picture by extension', () => {
  assert.equal(mediaKindOf('C:/a/b.MP4'), 'video')
  assert.equal(mediaKindOf('voice.opus'), 'audio')
  assert.equal(mediaKindOf('still.jpeg'), 'image')
  assert.equal(mediaKindOf('notes.txt'), null)
  assert.equal(mediaKindOf('noextension'), null)
  assert.equal(fileName('C:\\Videos\\take.mov'), 'take.mov')
  assert.equal(fileName('/home/me/take.mov'), 'take.mov')
})

const base = newEdit({ id: 'edit', name: 'Sample', now: 1 })
const added = addMedia(base, { kind: 'video', name: 'a.mp4', path: 'a.mp4', width: 640, height: 360, duration: 10, transcript: [{ start: 1, end: 2, text: 'hello' }, { start: 2, end: 3, text: ' world' }] })
const placed = placeMedia(added.doc, added.id, { track: 't1', start: 4 })

test('a preview highlights the items it moved, added or removed', () => {
  assert.deepEqual([...changedItemIds(placed.doc, placed.doc)], [])
  assert.deepEqual([...changedItemIds(added.doc, placed.doc)], [placed.id])
  assert.deepEqual([...changedItemIds(placed.doc, added.doc)], [placed.id])
  const moved = { ...placed.doc, items: placed.doc.items.map(i => ({ ...i, start: 6 })) }
  assert.deepEqual([...changedItemIds(placed.doc, moved)], [placed.id])
})

const words = [{ start: 5, end: 6, text: 'hello' }, { start: 6, end: 7, text: ' world' }]

test('picked words reach the AI in the video\'s own time', () => {
  const both = { track: 't1', anchor: 1, focus: 0 }
  assert.deepEqual(assistSelection(placed.doc, both, words), { media: added.id, range: { start: 1, end: 3 }, text: 'hello world' })
  assert.equal(assistSelection(null, both, words), null)
  assert.equal(assistSelection(placed.doc, null, words), null)
  assert.equal(assistSelection(placed.doc, { track: 't1', anchor: 0, focus: 5 }, words), null)
  assert.equal(assistSelection(placed.doc, { track: 'other', anchor: 0, focus: 1 }, words), null)
})

test('the picked range spans the first to the last picked word, in either direction', () => {
  assert.deepEqual(pickedRangeOf({ track: 't1', anchor: 1, focus: 0 }, words), { track: 't1', start: 5, end: 7 })
  assert.equal(pickedRangeOf(null, words), null)
  assert.equal(pickedRangeOf({ track: 't1', anchor: 0, focus: 4 }, words), null)
})

test('shift extends a word pick on the same track and starts afresh elsewhere', () => {
  const pick = { track: 't1', anchor: 2, focus: 2 }
  assert.deepEqual(pickWordAt(pick, 't1', 5, true), { track: 't1', anchor: 2, focus: 5 })
  assert.deepEqual(pickWordAt(pick, 't1', 5, false), { track: 't1', anchor: 5, focus: 5 })
  assert.deepEqual(pickWordAt(pick, 't2', 5, true), { track: 't2', anchor: 5, focus: 5 })
  assert.deepEqual(pickWordAt(null, 't1', 3, true), { track: 't1', anchor: 3, focus: 3 })
})

test('clicking items builds, keeps or clears the group chosen together', () => {
  assert.deepEqual(nextMulti(['a', 'b'], null, false, 'a'), [])
  assert.deepEqual(nextMulti(['a'], 'b', true, 'c'), ['a', 'c', 'b'])
  assert.deepEqual(nextMulti(['a', 'b'], 'b', false, 'a'), ['a', 'b'])
  assert.deepEqual(nextMulti(['a'], 'a', false, 'a'), ['a'])
  assert.deepEqual(nextMulti(['a', 'b'], 'c', false, 'a'), ['c'])
})

test('zoom stays between the whole edit and the deepest zoom, and fits back to the start', () => {
  assert.deepEqual(zoomViewBy({ zoom: 1.5, start: 3 }, 0.1, 60, 30), { zoom: 1, start: 0 })
  assert.equal(zoomViewBy({ zoom: MAX_TIMELINE_ZOOM, start: 0 }, 4, 60, 30).zoom, MAX_TIMELINE_ZOOM)
  const zoomed = zoomViewBy({ zoom: 1, start: 0 }, 2, 60, 30)
  assert.equal(zoomed.zoom, 2)
  assert.ok(zoomed.start >= 0 && zoomed.start <= 30)
})

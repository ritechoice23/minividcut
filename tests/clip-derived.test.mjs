import assert from 'node:assert/strict'
import test from 'node:test'

globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const { clipNameFor, keptEditFor, lockedOptionsFor, positionAxisFor } = await import('../src/clips/derived.ts')

const options = { format: 'landscape', framing: 'fit', position: { x: 0.2, y: 0.5 }, quality: 'lossless' }
const batch = (running, ids) => ({ ranges: ids.map(id => ({ id, start: 0, end: 1 })), states: [], weights: [], running, options })

test('a clip in a running export keeps the export’s shape until it ends', () => {
  assert.equal(lockedOptionsFor(batch(true, [3, 4]), 4), options)
  assert.equal(lockedOptionsFor(batch(true, [3, 4]), 5), undefined)
  assert.equal(lockedOptionsFor(batch(false, [3, 4]), 4), undefined)
  assert.equal(lockedOptionsFor(batch(true, [3]), null), undefined)
  assert.equal(lockedOptionsFor(null, 3), undefined)
})

test('the kept parts only count as an edit when they leave something out', () => {
  assert.equal(keptEditFor([], 60), false)
  assert.equal(keptEditFor([{ start: 0, end: 60 }], 60), false)
  assert.equal(keptEditFor([{ start: 2, end: 60 }], 60), true)
  assert.equal(keptEditFor([{ start: 0, end: 59 }], 60), true)
  assert.equal(keptEditFor([{ start: 0, end: 30 }, { start: 31, end: 60 }], 60), true)
})

test('a clip without a title is named by its place in the list', () => {
  const a = { id: 1, start: 0, end: 1 }
  const b = { id: 2, start: 1, end: 2, title: 'The hook' }
  const c = { id: 3, start: 2, end: 3 }
  const clips = [a, b, c]
  assert.equal(clipNameFor(clips, a), 'Clip 01')
  assert.equal(clipNameFor(clips, b), 'The hook')
  assert.equal(clipNameFor(clips, c), 'Clip 03')
})

const { timelineScaleFor, timelineScaleNow } = await import('../src/clips/derived.ts')
const scaleOf = (over = {}) => timelineScaleFor({ clips: [], keptRanges: [{ start: 0, end: 60 }], duration: 60, partial: false, sourceSpan: 60, showGaps: null, dragRanges: null, ...over })

test('the timeline shows the whole video until something is cut', () => {
  const scale = scaleOf({ clips: [{ id: 1, start: 0, end: 60 }] })
  assert.equal(scale.compact, false)
  assert.equal(scale.duration, 60)
  assert.equal(scale.toView(30), 30)
})

test('gaps between clips close by themselves after a cut, unless the person shows them', () => {
  const clips = [{ id: 1, start: 0, end: 10, segments: [{ start: 0, end: 4 }, { start: 6, end: 10 }] }, { id: 2, start: 30, end: 40 }]
  const closed = scaleOf({ clips })
  assert.equal(closed.compact, true)
  assert.equal(closed.duration, 18)
  assert.equal(closed.toView(30), 8)
  assert.equal(closed.toSource(8), 30)
  assert.equal(scaleOf({ clips, showGaps: true }).compact, false)
  assert.equal(scaleOf({ clips, partial: true }).compact, false)
})

test('a drag keeps the scale it started with', () => {
  const clips = [{ id: 1, start: 0, end: 10 }, { id: 2, start: 30, end: 40 }]
  const frozen = scaleOf({ clips, showGaps: false, dragRanges: [{ start: 0, end: 20 }] })
  assert.equal(frozen.duration, 20)
})

test('the scale read outside rendering follows the stores', () => {
  assert.equal(timelineScaleNow().duration, 0)
  assert.equal(timelineScaleNow(), timelineScaleNow())
})

test('a picture moves along the axis it overflows the frame on, and not at all before its shape is known', () => {
  assert.equal(positionAxisFor('portrait', 16 / 9, 'fill'), 'x')
  assert.equal(positionAxisFor('landscape', 9 / 16, 'fill'), 'y')
  assert.equal(positionAxisFor('landscape', 9 / 16, 'fit'), 'x')
  assert.equal(positionAxisFor('landscape', 16 / 9, 'fill'), null)
  assert.equal(positionAxisFor('portrait', 0, 'fill'), null)
})

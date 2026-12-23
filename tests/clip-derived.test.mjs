import assert from 'node:assert/strict'
import test from 'node:test'

globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const { clipNameFor, keptEditFor, lockedOptionsFor } = await import('../src/clips/derived.ts')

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

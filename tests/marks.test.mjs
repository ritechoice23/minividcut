import assert from 'node:assert/strict'
import test from 'node:test'
import { addMark, markNear, MAX_MARKS, readMarks, removeMark, stepMark, updateMark } from '../src/shared/marks.ts'
import { snapItem } from '../src/shared/snap.ts'

test('marks stay in time order and a second mark within a frame is ignored', () => {
  let marks = addMark([], 5, ' drop ')
  marks = addMark(marks, 2, 'intro')
  assert.deepEqual(marks.map(mark => [mark.id, mark.at, mark.label]), [['k2', 2, 'intro'], ['k1', 5, 'drop']])
  assert.equal(addMark(marks, 2.01), marks)
  assert.equal(addMark(marks, -4)[0].at, 0)
})

test('a list at the cap does not grow', () => {
  let marks = []
  for (let n = 0; n < MAX_MARKS; n++) marks = addMark(marks, n)
  assert.equal(marks.length, MAX_MARKS)
  assert.equal(addMark(marks, 999.5), marks)
})

test('remove, update, near and step work on a plain list and report no change by identity', () => {
  const marks = addMark(addMark([], 2, 'a'), 5, 'b')
  assert.equal(removeMark(marks, 'zzz'), marks)
  assert.equal(removeMark(marks, 'k1').length, 1)
  assert.deepEqual(removeMark(removeMark(marks, 'k1'), 'k2'), [])
  assert.equal(updateMark(marks, 'zzz', { label: 'x' }), marks)
  const moved = updateMark(marks, 'k1', { at: 9, label: ' late ' })
  assert.deepEqual(moved.map(mark => [mark.at, mark.label]), [[5, 'b'], [9, 'late']])
  assert.equal(markNear(marks, 4.8).label, 'b')
  assert.equal(markNear(marks, 9), undefined)
  assert.equal(stepMark(marks, 2).at, 5)
  assert.equal(stepMark(marks, 5, true).at, 2)
  assert.equal(stepMark(marks, 5), undefined)
})

test('reading saved marks drops what is not a mark and keeps the rest in order', () => {
  const read = readMarks([
    { id: 'b', at: 9, label: 'two' }, { id: 'a', at: 1.2345, label: 'one', color: '#f00' },
    { id: 'a', at: 3 }, { id: 'neg', at: -1 }, { id: 'nan', at: NaN }, { id: 7, at: 2 }, null, 'x', { id: 'far', at: 500 },
  ], 100)
  assert.deepEqual(read, [{ id: 'a', at: 1.235, label: 'one', color: '#f00' }, { id: 'b', at: 9, label: 'two' }])
  assert.deepEqual(readMarks(undefined), [])
  assert.deepEqual(readMarks({ id: 'a', at: 1 }), [])
})

test('snapping moves an item so its start or end lands on the nearest point', () => {
  assert.deepEqual(snapItem(4.9, 3, [5, 20], 0.2), { start: 5, at: 5 })
  assert.deepEqual(snapItem(1.9, 3, [5, 20], 0.2), { start: 2, at: 5 })
  assert.deepEqual(snapItem(10, 3, [5, 20], 0.2), { start: 10, at: null })
  assert.deepEqual(snapItem(0.1, 2, [0], 0.2), { start: 0, at: 0 })
})

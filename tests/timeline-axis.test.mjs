import test from 'node:test'
import assert from 'node:assert/strict'
import { joinedRanges, timelineAxis, visiblePieces } from '../src/timeline-axis.ts'

const source = [{ start: 0, end: 30 }]
const clip = { id: 1, start: 3, end: 15, segments: [{ start: 3, end: 6 }, { start: 10, end: 15 }] }

test('a tightened clip has one border and seeking skips the gap at the join', () => {
  const axis = timelineAxis(joinedRanges([clip], source, 30), 30)
  assert.equal(axis.duration, 8)
  assert.deepEqual(visiblePieces(clip, axis.toView), [{ start: 3, end: 15 }])
  assert.equal(axis.toSource(0), 3)
  assert.equal(axis.toSource(3), 10)
  assert.equal(axis.toSource(8), 15)
  assert.equal(axis.toView(8), 3)
  for (const t of [0, 2.5, 3, 4, 7.5, 8]) assert.equal(axis.toView(axis.toSource(t)), t)
  const original = timelineAxis([], 30)
  assert.equal(original.toSource(8), 8)
  assert.deepEqual(visiblePieces(clip, original.toView), clip.segments)
})

test('joins clips in source order without hiding footage retained by another clip', () => {
  const ranges = joinedRanges([{ id: 2, start: 20, end: 25 }, clip, { id: 3, start: 5, end: 8 }], source, 30)
  assert.deepEqual(ranges, [{ start: 3, end: 8 }, { start: 10, end: 15 }, { start: 20, end: 25 }])
  const axis = timelineAxis(ranges, 30)
  assert.equal(axis.duration, 15)
  assert.equal(axis.toSource(10), 20)
  assert.equal(visiblePieces(clip, axis.toView).length, 2)
  assert.equal(clip.segments[0].end, 6)
})

test('project deletions apply with or without saved clips', () => {
  const kept = [{ start: 0, end: 4 }, { start: 12, end: 30 }]
  assert.deepEqual(joinedRanges([clip], kept, 30), [{ start: 3, end: 4 }, { start: 12, end: 15 }])
  assert.equal(timelineAxis(joinedRanges([], kept, 30), 30).toSource(4), 12)
  assert.equal(timelineAxis([], 0).duration, 0)
})

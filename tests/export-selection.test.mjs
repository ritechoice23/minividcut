import assert from 'node:assert/strict'
import test from 'node:test'
import { exportChoice } from '../src/export-selection.ts'
import { keptParts } from '../src/clip.ts'

test('exporting only one clip exports exactly that clip', () => {
  // "Export only this clip" ticks just that clip.
  assert.deepEqual(exportChoice({ clipIds: [1, 2, 3], checked: new Set([2]) }), { includeWhole: false, clipIds: [2] })
})

test('the whole video is never exported when there are clips, even if row 0 is ticked', () => {
  assert.deepEqual(exportChoice({ clipIds: [1], checked: new Set([0, 1]) }), { includeWhole: false, clipIds: [1] })
})

test('with no clips, the one row (the edited video or current range) is what is exported', () => {
  assert.deepEqual(exportChoice({ clipIds: [], checked: new Set([0]) }), { includeWhole: true, clipIds: [] })
  assert.deepEqual(exportChoice({ clipIds: [], checked: new Set() }), { includeWhole: false, clipIds: [] })
})

const clip = (start, end, segments) => ({ id: 1, start, end, ...(segments ? { segments } : {}) })

test('a clip outside anything deleted is left exactly as it was', () => {
  assert.deepEqual(keptParts(clip(100, 130), [{ start: 0, end: 500 }], 1000), [{ start: 100, end: 130 }])
})

test('footage deleted from the video is left out of a clip that overlaps it', () => {
  // The clip runs 100–130; 110–120 was deleted.
  const kept = [{ start: 0, end: 110 }, { start: 120, end: 1000 }]
  assert.deepEqual(keptParts(clip(100, 130), kept, 1000), [{ start: 100, end: 110 }, { start: 120, end: 130 }])
})

test('a clip that starts or ends inside a deletion is shortened', () => {
  assert.deepEqual(keptParts(clip(100, 130), [{ start: 0, end: 90 }, { start: 105, end: 1000 }], 1000), [{ start: 105, end: 130 }])
  assert.deepEqual(keptParts(clip(100, 130), [{ start: 0, end: 125 }], 1000), [{ start: 100, end: 125 }])
})

test('a clip entirely inside deleted video has nothing left', () => {
  assert.deepEqual(keptParts(clip(100, 130), [{ start: 0, end: 50 }, { start: 200, end: 300 }], 1000), [])
})

test('each segment of a clip made of several pieces is trimmed on its own', () => {
  const pieces = clip(10, 90, [{ start: 10, end: 30 }, { start: 60, end: 90 }])
  assert.deepEqual(keptParts(pieces, [{ start: 0, end: 20 }, { start: 70, end: 1000 }], 1000), [{ start: 10, end: 20 }, { start: 70, end: 90 }])
})

test('an old export result is stale once the selection or a range changes', async () => {
  const { resultIsCurrent } = await import('../src/export-selection.ts')
  const exported = new Map([[1, '0-5']])
  const now = new Map([[1, '0-5'], [2, '7-9']])
  assert.equal(resultIsCurrent(exported, now, new Set([1])), true)
  assert.equal(resultIsCurrent(exported, now, new Set([1, 2])), false)
  assert.equal(resultIsCurrent(exported, now, new Set([2])), false)
  assert.equal(resultIsCurrent(exported, new Map([[1, '0-4']]), new Set([1])), false)
  assert.equal(resultIsCurrent(exported, new Map([[2, '7-9']]), new Set([1])), false)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { editDuration } from '../src/edit-doc.ts'
import { editFromRecording } from '../src/edit-recording.ts'

const file = { kind: 'video', path: 'C:/Videos/Record 2026-12-25 14.30.mp4', name: 'Record 2026-12-25 14.30.mp4', duration: 20, width: 1920, height: 1080 }
const input = { id: 'edit-1', now: 5 }

test('a recording opens as an edit of its own shape and name, already on the timeline', () => {
  const doc = editFromRecording(input, file, [])
  assert.equal(doc.name, 'Record 2026-12-25 14.30')
  assert.equal(doc.format, 'landscape')
  assert.equal(doc.media[0].path, file.path)
  assert.equal(doc.items.length, 1)
  assert.equal(editDuration(doc), 20)
  assert.equal(doc.markers, undefined)
  assert.equal(editFromRecording(input, { ...file, width: 1080, height: 1920 }, []).format, 'portrait')
})

test('marked moments become markers, and one past the end is left out', () => {
  const { markers } = editFromRecording(input, file, [2, 9.5, 21])
  assert.deepEqual(markers.map(({ at, label }) => [at, label]), [[2, 'Moment 1'], [9.5, 'Moment 2']])
})

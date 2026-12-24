import assert from 'node:assert/strict'
import test from 'node:test'
import { passingFailures, resumesAlone, retryPause } from '../src/publish-retry.ts'
import { nextUploads, publishReducer, restorableBatch, serializeBatch } from '../src/publish.ts'
import { uploadFailure } from '../src/youtube.ts'

const run = (actions, from = null) => actions.reduce(publishReducer, from)
const queue = (publishAt = [null, null, null]) => run([
  { type: 'begin', plan: {
    targets: [{ destination: 'youtube', channelId: 'UCa' }], privacy: 'private', madeForKids: false, staged: false,
    owners: [0, 1, 2], clipIds: [1, 2, 3], clipTitles: ['A', 'B', 'C'], clipDescriptions: ['', '', ''], clipPublishAt: publishAt,
  } },
  ...[0, 1, 2].map(index => ({ type: 'saved', index, path: `C:/out/${index}.mp4` })), { type: 'exportEnded' },
])
const fail = (index, error) => [{ type: 'start', index }, { type: 'failed', index, failure: uploadFailure(error) }]

test('an upload that failed on the connection is sent again by itself, and a refused one is not', () => {
  const batch = run([...fail(0, 'offline'), ...fail(1, 'YouTube rejected the upload (400): bad')], queue())
  assert.match(batch.units[0].state.error, /No connection to YouTube.*by itself/)
  assert.deepEqual(passingFailures(batch, 'connection'), [0])
  assert.deepEqual(passingFailures(batch, 'limit'), [])
  const again = run([{ type: 'retry', indices: passingFailures(batch, 'connection') }], batch)
  assert.deepEqual(again.units.map(unit => unit.state.status), ['waiting', 'failed', 'waiting'])
})

test('a daily limit holds the rest, and trying again later lets them all go', () => {
  const held = run(fail(0, 'quota'), queue())
  assert.deepEqual(nextUploads(held), [])
  assert.deepEqual(passingFailures(held, 'limit'), [0])
  assert.deepEqual(nextUploads(run([{ type: 'retry', indices: [0] }], held)), [0, 1, 2])
})

test('the pause grows while the connection stays away, and never past five minutes', () => {
  const pauses = [0, 1, 2, 3, 4, 50].map(tries => retryPause('connection', tries) / 1000)
  assert.deepEqual(pauses, [15, 30, 60, 120, 300, 300])
  assert.equal(retryPause('limit', 0), 3_600_000)
})

test('after a restart everything unsent goes on by itself, whatever had happened to it', () => {
  // One was refused, one lost its connection and one was half way when the app closed.
  const batch = run([...fail(0, 'YouTube rejected the upload (400): bad'), ...fail(1, 'offline'), { type: 'start', index: 2 }, { type: 'progress', index: 2, fraction: 0.5 }], queue())
  const restored = restorableBatch(serializeBatch(batch))
  assert.equal(restored.units[1].state.later, 'connection', 'why it failed is kept')
  assert.ok(resumesAlone(restored, Date.now()))
  assert.deepEqual(nextUploads(run([{ type: 'restore', batch: restored }])), [0, 1, 2])
})

test('a publish time that went by while the app was closed is asked about first', () => {
  const now = Date.parse('2030-01-02T00:00:00Z')
  assert.equal(resumesAlone(queue(['2030-01-01T09:00:00.000Z', null, null]), now), false)
  assert.equal(resumesAlone(queue(['2030-01-03T09:00:00.000Z', null, null]), now), true)
})

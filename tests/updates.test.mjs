import assert from 'node:assert/strict'
import test from 'node:test'
import { canStartUpdate, createDownloadTracker, createPendingInstall, formatBytes, formatTimeRemaining, parseReleaseNotes, updateIndicatorLabel, updateReducer } from '../src/updates.ts'

const info = { currentVersion: '1.21.0', version: '2.0.0', notes: ['New things'] }
const downloadMetrics = { bytesPerSecond: null, secondsRemaining: null, finished: false }

test('download tracker accumulates chunks and reports a bounded percentage', () => {
  const tracker = createDownloadTracker()
  assert.deepEqual(tracker.apply({ event: 'Started', data: { contentLength: 200 } }), {
    downloaded: 0, total: 200, percent: 0, ...downloadMetrics,
  })
  assert.equal(tracker.apply({ event: 'Progress', data: { chunkLength: 50 } }).percent, 25)
  assert.equal(tracker.apply({ event: 'Progress', data: { chunkLength: 180 } }).percent, 100)
  assert.equal(tracker.apply({ event: 'Finished' }).percent, 100)
})

test('download estimates use elapsed transfer time and stop once verification begins', () => {
  let now = 1000
  const tracker = createDownloadTracker(() => now)
  tracker.apply({ event: 'Started', data: { contentLength: 1000 } })
  now = 1500
  assert.equal(tracker.apply({ event: 'Progress', data: { chunkLength: 100 } }).secondsRemaining, null)
  now = 3000
  assert.deepEqual(tracker.apply({ event: 'Progress', data: { chunkLength: 300 } }), {
    downloaded: 400, total: 1000, percent: 40, bytesPerSecond: 200, secondsRemaining: 3, finished: false,
  })
  assert.deepEqual(tracker.apply({ event: 'Finished' }), {
    downloaded: 400, total: 1000, percent: 100, bytesPerSecond: null, secondsRemaining: null, finished: true,
  })
})

test('unknown-size transfers can report speed without guessing a percentage or ETA', () => {
  let now = 0
  const tracker = createDownloadTracker(() => now)
  tracker.apply({ event: 'Started', data: {} })
  now = 2000
  assert.deepEqual(tracker.apply({ event: 'Progress', data: { chunkLength: 512 } }), {
    downloaded: 512, total: null, percent: null, bytesPerSecond: 256, secondsRemaining: null, finished: false,
  })
})

test('remaining time uses compact whole seconds, minutes, and hours', () => {
  assert.equal(formatTimeRemaining(4.2), '5s')
  assert.equal(formatTimeRemaining(75), '1m 15s')
  assert.equal(formatTimeRemaining(3660), '1h 1m')
})

test('download tracker handles a missing content length and ignores bad chunks', () => {
  const tracker = createDownloadTracker()
  assert.equal(tracker.apply({ event: 'Started', data: {} }).percent, null)
  assert.equal(tracker.apply({ event: 'Progress', data: { chunkLength: -5 } }).downloaded, 0)
  assert.equal(tracker.apply({ event: 'Progress', data: { chunkLength: 64 } }).total, null)
})

test('formatBytes only describes positive finite sizes', () => {
  assert.equal(formatBytes(0), '')
  assert.equal(formatBytes(Number.NaN), '')
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2 KB')
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB')
})

test('update moves from available to background download to a ready-to-install prompt', () => {
  let state = updateReducer({ phase: 'idle' }, { type: 'checking' })
  assert.equal(state.phase, 'checking')
  state = updateReducer(state, { type: 'available', info })
  assert.deepEqual(state, { phase: 'available', info })
  state = updateReducer(state, { type: 'download', info, snapshot: { downloaded: 0, total: 100, percent: 0, ...downloadMetrics } })
  assert.equal(state.phase, 'downloading')
  state = updateReducer(state, { type: 'progress', snapshot: { downloaded: 50, total: 100, percent: 50, ...downloadMetrics } })
  assert.deepEqual(state, { phase: 'downloading', info, downloaded: 50, total: 100, percent: 50, ...downloadMetrics })
  state = updateReducer(state, { type: 'ready' })
  assert.deepEqual(state, { phase: 'ready', info })
  state = updateReducer(state, { type: 'installing' })
  assert.deepEqual(state, { phase: 'installing', info })
  assert.deepEqual(updateReducer(state, { type: 'idle' }), { phase: 'idle' })
})

test('late download events cannot overwrite a settled update state', () => {
  const available = updateReducer({ phase: 'idle' }, { type: 'available', info })
  assert.equal(updateReducer(available, { type: 'ready' }), available)
  const downloading = updateReducer({ phase: 'idle' }, { type: 'download', info,
    snapshot: { downloaded: 10, total: 100, percent: 10, ...downloadMetrics } })
  const readyDownload = updateReducer(downloading, { type: 'ready' })
  assert.deepEqual(updateReducer(readyDownload, { type: 'progress',
    snapshot: { downloaded: 90, total: 100, percent: 90, ...downloadMetrics } }), readyDownload)
  assert.equal(updateReducer(readyDownload, { type: 'ready' }), readyDownload)
  const failed = updateReducer(downloading, { type: 'error', message: 'Failed', detail: 'boom' })
  assert.deepEqual(failed, { phase: 'error', message: 'Failed', detail: 'boom', info })
})

test('a deferred update is remembered once and consumed on the next launch', () => {
  const store = new Map()
  const storage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: key => void store.delete(key),
  }
  const pending = createPendingInstall(storage)
  assert.equal(pending.peek(), null)
  pending.defer('2.0.0')
  assert.equal(pending.peek(), '2.0.0')
  assert.equal(pending.consume(), '2.0.0')
  assert.equal(pending.consume(), null)
  assert.equal(pending.peek(), null)
})

test('the top-bar indicator reports available, download, verification, and restart states', () => {
  assert.equal(updateIndicatorLabel({ phase: 'idle' }), null)
  assert.equal(updateIndicatorLabel({ phase: 'current' }), null)
  assert.equal(updateIndicatorLabel({ phase: 'available', info }), 'Update 2.0.0')
  assert.equal(updateIndicatorLabel({ phase: 'downloading', info, downloaded: 25, total: 100, percent: 25, ...downloadMetrics }), 'Downloading 25%')
  assert.equal(updateIndicatorLabel({ phase: 'downloading', info, downloaded: 0, total: null, percent: null, ...downloadMetrics }), 'Downloading…')
  assert.equal(updateIndicatorLabel({ phase: 'downloading', info, downloaded: 100, total: 100, percent: 100,
    ...downloadMetrics, finished: true }), 'Verifying…')
  assert.equal(updateIndicatorLabel({ phase: 'ready', info }), 'Update ready')
  assert.equal(updateIndicatorLabel({ phase: 'installing', info }), 'Installing…')
  assert.equal(updateIndicatorLabel({ phase: 'error', message: 'Failed', detail: 'boom', info: null }), 'Update failed')
})

test('a failed download or install can be retried from the error state', () => {
  assert.equal(canStartUpdate('available', 'download', 'download'), true)
  assert.equal(canStartUpdate('ready', 'download', 'install'), true)
  assert.equal(canStartUpdate('error', 'download', 'download'), true)
  assert.equal(canStartUpdate('error', 'install', 'install'), true)
  assert.equal(canStartUpdate('error', 'install', 'download'), false)
  assert.equal(canStartUpdate('error', 'download', 'install'), false)
  assert.equal(canStartUpdate('downloading', 'download', 'download'), false)
  assert.equal(canStartUpdate('installing', 'install', 'install'), false)
})

test('release notes are flattened into short lines for the prompt', () => {
  assert.deepEqual(parseReleaseNotes(undefined), [])
  assert.deepEqual(parseReleaseNotes('## What’s new\n- [Fix a bug](https://example.com)\n\n* Add a feature\n1. Third item\n4. Fourth item', 2), [
    'What’s new',
    'Fix a bug',
  ])
  assert.deepEqual(parseReleaseNotes('<!-- skip me\nand this -->\n- **Design your clips.** Adjust size and opacity.\n- Rename with `F2`.'), [
    'Design your clips. Adjust size and opacity.',
    'Rename with F2.',
  ])
  assert.equal(parseReleaseNotes('x'.repeat(401))[0], `${'x'.repeat(399)}…`)
})

test('update errors are explained in plain words with a next step', async () => {
  const { describeUpdateError } = await import('../src/updates.ts')
  assert.match(describeUpdateError('signature verification failed', 'download'), /security check/)
  assert.match(describeUpdateError('Invalid encoding in minisign data', 'download'), /security check/)
  assert.match(describeUpdateError('error sending request for url (https://github.com/x)', 'download'), /reach GitHub/)
  assert.match(describeUpdateError('request timed out', 'download'), /reach GitHub/)
  assert.match(describeUpdateError('Download request failed with status: 404', 'download'), /still be uploading/)
  assert.match(describeUpdateError('Access is denied. (os error 5)', 'install'), /replace MiniVidCut/)
  assert.match(describeUpdateError('Access is denied. (os error 5)', 'download'), /disk space/)
  assert.match(describeUpdateError('There is not enough space on the disk. (os error 112)', 'download'), /disk space/)
  assert.match(describeUpdateError('something odd', 'install'), /installed/)
  assert.match(describeUpdateError('', 'download'), /downloaded/)
})

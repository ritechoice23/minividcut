import assert from 'node:assert/strict'
import test from 'node:test'
import { uploadFailure } from '../src/youtube.ts'
import {
  eligibleTargets, nextUploads, beginBatch, unitsOfClip, interruptedCount, restorableBatch, serializeBatch, unfinishedUnits, withoutMissingFiles, changeEdit, defaultPublishTitle, resolveClipText, cleanDescription, cleanTitle, clipPublishStates, publishCountsFor, nextUpload, publishBusy, publishCounts, publishReducer,
  unitTitles, uploadMetadata, episodeLink,
} from '../src/publish.ts'

const plan = (over = {}) => ({
  targets: [{ destination: 'youtube', channelId: 'UCone' }], privacy: 'unlisted', madeForKids: false,
  clipTitles: ['Moon Tour', 'Lava'], clipDescriptions: [' Made with love ', ' Made with love '], clipPublishAt: [null, null], staged: false, owners: [0, 1], clipIds: [10, 11], ...over,
})
const run = (actions, start = null) => actions.reduce(publishReducer, start)

test('the source URL survives queue recovery and only completed YouTube uploads get Studio links', () => {
  const episodeUrl = 'https://youtu.be/8Kq2mY7rN4s?t=42'
  const projectId = 'fca9e4a6-f77b-404a-8c4d-d1700c044d52'
  const batch = run([
    { type: 'begin', plan: plan({ episodeUrl, episodeProjectId: projectId, targets: [{ destination: 'youtube', channelId: 'UCone' }, { destination: 'facebook', channelId: 'page' }] }) },
    { type: 'saved', index: 0, path: 'clip-one.mp4' },
    { type: 'saved', index: 2, path: 'clip-two.mp4' },
    { type: 'start', index: 0 },
    { type: 'finished', index: 0, videoId: 'jq2Ghd7ZwP0', url: 'https://youtu.be/jq2Ghd7ZwP0' },
  ])
  const clips = clipPublishStates(restorableBatch(serializeBatch(batch)))
  assert.deepEqual(clips.get(10)?.episode, { url: episodeUrl, projectId, studioLinks: ['https://studio.youtube.com/video/jq2Ghd7ZwP0/edit'] })
  assert.deepEqual(clips.get(11)?.episode, { url: episodeUrl, projectId, studioLinks: [] })
  assert.equal(episodeLink('  ' + episodeUrl + '  '), episodeUrl)
  assert.equal(episodeLink('file:///C:/episode.mp4'), undefined)
  assert.equal(episodeLink('https://name:password@example.org/episode'), undefined)
  assert.equal(clipPublishStates(beginBatch(plan())).get(10)?.episode, undefined)
})

test('titles get a part suffix only when a clip made several files, and stay within YouTube’s limits', () => {
  assert.deepEqual(unitTitles([0, 0, 1], ['Moon Tour', 'Lava']), ['Moon Tour (part 1 of 2)', 'Moon Tour (part 2 of 2)', 'Lava'])
  const long = unitTitles([0, 0], ['x'.repeat(200), ''])
  assert.ok(long.every(title => Array.from(title).length <= 100))
  assert.ok(long[1].endsWith('(part 2 of 2)'))
  assert.deepEqual(unitTitles([0], ['']), ['Clip'])
  assert.equal(cleanTitle('Bad <b>title</b>\nsecond line'), 'Bad btitle/b second line')
  assert.equal(cleanDescription(' a <script> b '), 'a script b')
})

test('uploads start only once their file exists, and one account sends several at once', () => {
  let batch = run([{ type: 'begin', plan: plan() }])
  assert.equal(nextUpload(batch), null, 'nothing is ready before a file is saved')
  batch = run([{ type: 'saved', index: 1, path: 'C:\\clips\\lava.mp4' }], batch)
  assert.equal(nextUpload(batch), 1, 'clip 2 finished first and goes first')
  batch = run([{ type: 'saved', index: 0, path: 'C:\\clips\\moon.mp4' }, { type: 'start', index: 1 }], batch)
  assert.deepEqual(batch.active, [1])
  assert.equal(nextUpload(batch), 0, 'the second file does not wait for the first to finish')
  batch = run([{ type: 'start', index: 0 }], batch)
  assert.deepEqual(batch.active, [1, 0])
  batch = run([{ type: 'finished', index: 1, videoId: 'v1', url: 'https://youtu.be/v1' }], batch)
  assert.deepEqual(batch.active, [0])
  assert.equal(nextUpload(batch), null)
})

test('progress only moves forward and only for the file being uploaded', () => {
  let batch = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }])
  batch = run([{ type: 'progress', index: 0, fraction: 0.6 }, { type: 'progress', index: 0, fraction: 0.2 }, { type: 'progress', index: 1, fraction: 0.9 }], batch)
  assert.deepEqual(batch.units[0].state, { status: 'uploading', fraction: 0.6 })
  assert.deepEqual(batch.units[1].state, { status: 'waiting' })
  batch = run([{ type: 'progress', index: 0, fraction: Number.NaN }, { type: 'progress', index: 0, fraction: 7 }], batch)
  assert.equal(batch.units[0].state.fraction, 1)
})

test('a failed upload frees the queue, keeps its file and can be retried', () => {
  let batch = run([
    { type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('YouTube is limiting uploads from MiniVidCut right now. Try again later.') },
  ])
  assert.deepEqual(batch.active, [])
  assert.equal(nextUpload(batch), 1, 'the next clip still uploads')
  assert.deepEqual(batch.units[0].state, { status: 'failed', error: 'YouTube is limiting uploads from MiniVidCut right now. Try again later.', reconnect: false })
  batch = run([{ type: 'retry', indices: [0] }], batch)
  assert.equal(batch.units[0].state.status, 'waiting')
  assert.equal(batch.units[0].path, 'a.mp4')
})

test('a revoked sign-in is flagged so the interface can offer to reconnect', () => {
  const batch = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('reconnect') }])
  assert.equal(batch.units[0].state.reconnect, true)
  assert.match(batch.units[0].state.error, /Connect it again/)
})

test('canceling stops what is waiting, keeps finished uploads, and leaves files retryable', () => {
  let batch = run([
    { type: 'begin', plan: plan({ owners: [0, 1, 1], clipTitles: ['A', 'B'] }) },
    { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v', url: 'https://youtu.be/v' },
    { type: 'start', index: 1 }, { type: 'cancel' }, { type: 'failed', index: 1, failure: uploadFailure('canceled') },
  ])
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['published', 'canceled', 'canceled'])
  assert.equal(publishBusy(batch), false)
  batch = run([{ type: 'retry', indices: [1, 2] }], batch)
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['published', 'waiting', 'canceled'], 'a file that was never made cannot be retried')
})

test('clips whose export failed are skipped once the export ends, not left waiting forever', () => {
  let batch = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }])
  assert.equal(publishBusy(batch), true)
  batch = run([{ type: 'exportEnded' }], batch)
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['waiting', 'skipped'])
  assert.equal(publishBusy(batch), true, 'the saved file still has to go up')
  batch = run([{ type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v', url: 'u' }], batch)
  assert.equal(publishBusy(batch), false)
  assert.deepEqual(publishCounts(batch), { total: 1, published: 1, failed: 0, uploading: 0, waiting: 0 }, 'a file that was never made is not counted as an upload')
})

test('a video exported as one file shows one upload with no "part" in its title', () => {
  // An edited video with several kept ranges is still a single exported file.
  const batch = run([{ type: 'begin', plan: plan({ clipTitles: ['Edited video'], clipDescriptions: [''], clipPublishAt: [null], owners: [0], clipIds: [0] }) }])
  assert.equal(batch.units.length, 1)
  assert.equal(batch.units[0].title, 'Edited video')
})

test('a file reported saved twice, or late, does not restart or reopen anything', () => {
  let batch = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 0, path: 'other.mp4' }])
  assert.equal(batch.units[0].path, 'a.mp4')
  batch = run([{ type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v', url: 'u' }, { type: 'saved', index: 0, path: 'a.mp4' }], batch)
  assert.equal(batch.units[0].state.status, 'published')
  assert.equal(run([{ type: 'saved', index: 9, path: 'x' }], batch), batch)
  assert.equal(run([{ type: 'saved', index: 0, path: 'x' }], null), null)
})

test('each clip shows one status that folds in all of its files', () => {
  const batch = run([
    { type: 'begin', plan: plan({ owners: [0, 0, 1], clipTitles: ['A', 'B'], clipIds: [10, 11] }) },
    { type: 'saved', index: 0, path: 'a1.mp4' }, { type: 'saved', index: 1, path: 'a2.mp4' },
    { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v', url: 'https://youtu.be/v' },
  ])
  const states = clipPublishStates(batch)
  assert.deepEqual(states.get(10), { status: 'uploading', fraction: 0.5, files: 2, filesDone: 1, live: false })
  assert.deepEqual(states.get(11), { status: 'waiting' })
  const done = run([{ type: 'start', index: 1 }, { type: 'finished', index: 1, videoId: 'w', url: 'https://youtu.be/w' }], batch)
  assert.deepEqual(clipPublishStates(done).get(10), { status: 'published', places: [{ destination: 'youtube', channelId: 'UCone', id: 'v', url: 'https://youtu.be/v' }], files: 2, publishAt: null })
  const broken = run([{ type: 'start', index: 1 }, { type: 'failed', index: 1, failure: uploadFailure('Nope') }], batch)
  assert.equal(clipPublishStates(broken).get(10).status, 'failed')
  assert.equal(clipPublishStates(null).size, 0)
})

test('what is sent to YouTube is the cleaned title, the shared description and the chosen privacy', () => {
  const batch = beginBatch(plan({ clipTitles: ['A <b> clip'], clipDescriptions: [' Made with love '], owners: [0], clipIds: [10], madeForKids: true, privacy: 'private' }))
  assert.deepEqual(uploadMetadata(batch, 0), { title: 'A b clip', description: 'Made with love', tags: [], privacy: 'private', madeForKids: true, publishAt: null })
})

test('reset clears everything', () => {
  assert.equal(run([{ type: 'begin', plan: plan() }, { type: 'reset' }]), null)
})

test('a clip uses its own title and description when it has them, and the shared ones otherwise', () => {
  assert.deepEqual(resolveClipText('Moon Tour', 'Shared text'), { title: 'Moon Tour', description: 'Shared text', customTitle: false, customDescription: false })
  assert.deepEqual(resolveClipText('Moon Tour', 'Shared text', { title: ' Moon Tour: the movie ', description: ' Just this one ' }),
    { title: 'Moon Tour: the movie', description: 'Just this one', customTitle: true, customDescription: true })
  assert.equal(resolveClipText('Moon Tour', 'Shared text', { title: '   ', description: '   ' }).description, 'Shared text')
  assert.equal(resolveClipText('Moon Tour', '', { title: 'Moon Tour' }).customTitle, false, 'typing the default back is not a customization')
})

test('edits are kept per clip, and clearing a field or the whole edit removes it', () => {
  let edits = changeEdit({}, 10, { title: 'A' })
  edits = changeEdit(edits, 10, { description: 'Desc' })
  edits = changeEdit(edits, 11, { description: 'Other' })
  assert.deepEqual(edits, { 10: { title: 'A', description: 'Desc' }, 11: { description: 'Other' } })
  assert.deepEqual(changeEdit(edits, 10, { title: '  ' }), { 10: { description: 'Desc' }, 11: { description: 'Other' } })
  assert.deepEqual(changeEdit(changeEdit(edits, 10, { title: '' }), 10, { description: '' }), { 11: { description: 'Other' } })
  assert.equal(edits[10].title, 'A', 'the previous edits object is not changed')
})

test('each file is uploaded with its own clip’s description', () => {
  const batch = beginBatch(plan({ clipDescriptions: ['Only for Moon', 'Shared'], owners: [0, 1, 1], clipTitles: ['Moon', 'Lava'], clipIds: [10, 11] }))
  assert.deepEqual(batch.units.map(unit => unit.description), ['Only for Moon', 'Shared', 'Shared'])
  assert.equal(uploadMetadata(batch, 1).description, 'Shared')
})

test('default YouTube titles use the clip title, then the video name and clip number', () => {
  assert.equal(defaultPublishTitle({ title: ' Lava plains ', whole: false }, 'Moon Tour', 2), 'Lava plains')
  assert.equal(defaultPublishTitle({ title: '', whole: false }, 'Moon Tour', 2), 'Moon Tour – Clip 02')
  assert.equal(defaultPublishTitle({ whole: false }, '', 12), 'Clip – Clip 12')
  assert.equal(defaultPublishTitle({ title: 'Edited video', whole: true }, 'Moon Tour', 1), 'Moon Tour')
})

test('each clip is sent with its own go-public time, private until then, whatever privacy was chosen', () => {
  const batch = beginBatch(plan({
    privacy: 'public', clipPublishAt: ['2026-12-01T17:00:00.000Z', '2026-12-02T17:00:00.000Z'], owners: [0, 1, 1],
  }))
  assert.deepEqual(batch.units.map(unit => unit.publishAt), ['2026-12-01T17:00:00.000Z', '2026-12-02T17:00:00.000Z', '2026-12-02T17:00:00.000Z'])
  const sent = uploadMetadata(batch, 1)
  assert.equal(sent.privacy, 'private')
  assert.equal(sent.publishAt, '2026-12-02T17:00:00.000Z')
  const now = uploadMetadata(beginBatch(plan({ privacy: 'public' })), 0)
  assert.equal(now.privacy, 'public')
  assert.equal(now.publishAt, null)
})

test('a scheduled clip shows when it goes public once it is up', () => {
  const batch = run([
    { type: 'begin', plan: plan({ clipPublishAt: ['2026-12-01T17:00:00.000Z', null] }) },
    { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v', url: 'https://youtu.be/v' },
  ])
  assert.deepEqual(clipPublishStates(batch).get(10), { status: 'published', places: [{ destination: 'youtube', channelId: 'UCone', id: 'v', url: 'https://youtu.be/v' }], files: 1, publishAt: '2026-12-01T17:00:00.000Z' })
})

test('copies made only for uploading are marked, so the app knows to delete them', () => {
  assert.equal(beginBatch(plan({ staged: true })).staged, true)
  assert.equal(beginBatch(plan()).staged, false)
})

test('hitting the daily limit holds the rest of the queue instead of failing each clip in turn', () => {
  let batch = run([
    { type: 'begin', plan: plan({ owners: [0, 1, 1], clipTitles: ['A', 'B'] }) },
    { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' }, { type: 'saved', index: 2, path: 'c.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('quota') },
  ])
  assert.deepEqual(batch.active, [])
  assert.equal(nextUpload(batch), null, 'nothing more is sent')
  assert.equal(publishBusy(batch), false, 'the person is free to act')
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['failed', 'waiting', 'waiting'])
  const shown = clipPublishStates(batch)
  assert.equal(shown.get(10).status, 'failed')
  assert.match(shown.get(10).error, /daily upload limit/)
  assert.equal(shown.get(11).status, 'failed', 'clips on hold show why instead of "waiting"')
  assert.deepEqual(publishCounts(batch), { total: 3, published: 0, failed: 3, uploading: 0, waiting: 0 })
  // Files that finish encoding while on hold join the line but are not sent.
  batch = run([{ type: 'exportEnded' }], batch)
  assert.equal(nextUpload(batch), null)
  // Trying again lifts the hold, and everything resumes in order.
  batch = run([{ type: 'retry', indices: [0] }], batch)
  assert.equal(batch.pauses.youtube, undefined)
  assert.equal(nextUpload(batch), 0)
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['waiting', 'waiting', 'waiting'])
})

test('canceling lifts a hold, and other failures never hold the queue', () => {
  let batch = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('quota') }])
  batch = run([{ type: 'cancel' }], batch)
  assert.equal(batch.pauses.youtube, undefined)
  const other = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('Nope') }])
  assert.equal(other.pauses.youtube, undefined)
  assert.equal(nextUpload(other), 1, 'one bad video does not stop the others')
})

test('one clip can be canceled while the others keep waiting and uploading', () => {
  let batch = run([
    { type: 'begin', plan: plan({ owners: [0, 1, 1, 0], clipTitles: ['A', 'B'], clipIds: [10, 11] }) },
    { type: 'saved', index: 0, path: 'a1.mp4' }, { type: 'saved', index: 1, path: 'b1.mp4' },
    { type: 'saved', index: 2, path: 'b2.mp4' }, { type: 'saved', index: 3, path: 'a2.mp4' },
  ])
  assert.deepEqual(unitsOfClip(batch, 11), [1, 2])
  assert.deepEqual(unitsOfClip(batch, 99), [])
  batch = run([{ type: 'cancel', indices: unitsOfClip(batch, 11) }], batch)
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['waiting', 'canceled', 'canceled', 'waiting'])
  assert.equal(nextUpload(batch), 0, 'the other clip still uploads')
  assert.deepEqual(clipPublishStates(batch).get(11), { status: 'canceled', retryable: true }, 'files are kept, so it can be uploaded later')
  batch = run([{ type: 'retry', indices: [1, 2] }], batch)
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['waiting', 'waiting', 'waiting', 'waiting'])
})

test('canceling a clip that is uploading now leaves it to the upload to stop, and the queue moves on', () => {
  let batch = run([
    { type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' }, { type: 'start', index: 0 },
  ])
  batch = run([{ type: 'cancel', indices: [0] }], batch)
  assert.equal(batch.units[0].state.status, 'uploading', 'the running upload is stopped by the app, then reported')
  batch = run([{ type: 'failed', index: 0, failure: uploadFailure('canceled') }], batch)
  assert.equal(batch.units[0].state.status, 'canceled')
  assert.equal(nextUpload(batch), 1)
})

test('canceling one clip does not lift a daily-limit hold, but canceling everything does', () => {
  const held = run([
    { type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('quota') },
  ])
  assert.ok(run([{ type: 'cancel', indices: [1] }], held).pauses.youtube)
  assert.equal(run([{ type: 'cancel' }], held).pauses.youtube, undefined)
})

test('temporary copies are forgotten when canceled, so "Upload now" is not offered for them', () => {
  let batch = run([
    { type: 'begin', plan: plan({ staged: true }) }, { type: 'saved', index: 0, path: 'stage/a.mp4' }, { type: 'saved', index: 1, path: 'stage/b.mp4' },
    { type: 'start', index: 0 },
  ])
  batch = run([{ type: 'cancel' }, { type: 'failed', index: 0, failure: uploadFailure('canceled') }], batch)
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['canceled', 'canceled'])
  assert.deepEqual(batch.units.map(unit => unit.path), [undefined, undefined], 'the files are deleted by the app')
  assert.deepEqual(clipPublishStates(batch).get(10), { status: 'canceled', retryable: false })
  assert.equal(run([{ type: 'retry', indices: [0, 1] }], batch).units[0].state.status, 'canceled', 'nothing to retry without a file')
})

const interrupted = () => run([
  { type: 'begin', plan: plan({ owners: [0, 1, 2], clipTitles: ['A', 'B', 'C'], clipIds: [10, 11, 12], staged: true, clipPublishAt: ['2030-01-01T17:00:00.000Z', null, null] }) },
  { type: 'saved', index: 0, path: 'C:/stage/a.mp4' }, { type: 'saved', index: 1, path: 'C:/stage/b.mp4' },
  { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v1', url: 'https://youtu.be/v1' },
  { type: 'start', index: 1 }, { type: 'progress', index: 1, fraction: 0.4 },
])

test('an unfinished queue is kept, and one with nothing left to send is not', () => {
  assert.equal(serializeBatch(null), null)
  assert.ok(serializeBatch(interrupted()))
  assert.equal(unfinishedUnits(interrupted()), 1)
  const done = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'v', url: 'u' }, { type: 'exportEnded' }])
  assert.equal(serializeBatch(done), null, 'a unit that never got a file and one already on YouTube need no resuming')
})

test('after a restart the interrupted upload waits to be resumed, and finished ones stay finished', () => {
  const restored = restorableBatch(serializeBatch(interrupted()))
  assert.deepEqual(restored.units.map(unit => unit.state.status), ['published', 'waiting', 'skipped'])
  assert.equal(restored.units[0].publishAt, '2030-01-01T17:00:00.000Z')
  assert.equal(restored.staged, true)
  assert.deepEqual(restored.active, [])
  assert.equal(restored.exportDone, true)
  assert.equal(interruptedCount(restored), 1)
  assert.equal(nextUpload(restored), 1, 'resuming starts with the interrupted file')
  assert.equal(restored.units[1].path, 'C:/stage/b.mp4')
})

test('failed uploads are offered again after a restart, and canceled ones are not', () => {
  const batch = run([
    { type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('Nope') }, { type: 'cancel', indices: [1] },
  ])
  const offered = restorableBatch(JSON.stringify(batch))
  assert.deepEqual(offered.units.map(unit => unit.state.status), ['failed', 'canceled'])
  assert.equal(interruptedCount(offered), 1)
  assert.deepEqual(run([{ type: 'restore', batch: offered }]).units.map(unit => unit.state.status), ['waiting', 'canceled'], 'resuming tries the failed one again')
  assert.equal(withoutMissingFiles(offered, [false, true]), null, 'its file is gone')
  const stopped = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'cancel' }])
  assert.equal(restorableBatch(JSON.stringify(stopped)), null, 'the person stopped these, so there is nothing to offer')
  const mixed = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' }, { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('Nope') }])
  assert.deepEqual(restorableBatch(JSON.stringify(mixed)).units.map(unit => unit.state.status), ['failed', 'waiting'])
})

test('a queue restored from disk is checked strictly and anything damaged is ignored', () => {
  const good = JSON.parse(serializeBatch(interrupted()))
  const damage = change => JSON.stringify(change(structuredClone(good)))
  assert.equal(restorableBatch(null), null)
  assert.equal(restorableBatch('not json'), null)
  assert.equal(restorableBatch('[]'), null)
  assert.equal(restorableBatch(damage(batch => { batch.channelId = '../etc' })), null)
  assert.equal(restorableBatch(damage(batch => { batch.privacy = 'everyone' })), null)
  assert.equal(restorableBatch(damage(batch => { batch.units = [] })), null)
  assert.equal(restorableBatch(damage(batch => { batch.owners = [0] })), null)
  assert.equal(restorableBatch(damage(batch => { batch.units[1].title = 'x'.repeat(500) })), null)
  assert.equal(restorableBatch(damage(batch => { batch.units[1].publishAt = 'next week' })), null)
  assert.equal(restorableBatch(damage(batch => { batch.units[1].state = null })), null)
  assert.equal(restorableBatch(damage(batch => { batch.units[1].path = 42 })), null, 'a bad path means there is no file to send, so nothing is offered')
  assert.ok(restorableBatch(JSON.stringify(good)))
})

test('uploads whose files are gone are dropped, and the offer disappears when none are left', () => {
  const restored = restorableBatch(serializeBatch(interrupted()))
  assert.equal(withoutMissingFiles(restored, [true, false, true]), null)
  const two = restorableBatch(serializeBatch(run([
    { type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'progress', index: 0, fraction: 0.5 },
  ])))
  assert.deepEqual(two.units.map(unit => unit.state.status), ['waiting', 'waiting'])
  const kept = withoutMissingFiles(two, [false, true])
  assert.deepEqual(kept.units.map(unit => unit.state.status), ['skipped', 'waiting'])
  assert.equal(interruptedCount(kept), 1)
})

test('restoring puts the queue back, but never over uploads that are running now', () => {
  const restored = restorableBatch(serializeBatch(interrupted()))
  assert.equal(run([{ type: 'restore', batch: restored }]).units[1].state.status, 'waiting')
  const running = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }])
  assert.equal(run([{ type: 'restore', batch: restored }], running), running)
})

test('a clip that is still being made can start uploading before its file exists', () => {
  let batch = run([{ type: 'begin', plan: plan({ staged: true }) }])
  assert.equal(nextUpload(batch), null)
  batch = run([{ type: 'streamReady', index: 1, id: 'job:1' }], batch)
  assert.equal(nextUpload(batch), 1, 'the clip being written can go up now')
  assert.equal(publishBusy(batch), true)
  batch = run([{ type: 'start', index: 1 }, { type: 'progress', index: 1, fraction: 0.3 }], batch)
  assert.deepEqual(batch.active, [1])
  assert.deepEqual(clipPublishStates(batch).get(11), { status: 'uploading', fraction: 0.3, files: 1, filesDone: 0, live: true })
  // The finished file is handed over while it is still uploading, and the upload carries on.
  batch = run([{ type: 'saved', index: 1, path: 'C:\stage\lava.mp4' }], batch)
  assert.equal(batch.units[1].path, 'C:\stage\lava.mp4')
  assert.equal(batch.units[1].state.status, 'uploading')
  assert.equal(clipPublishStates(batch).get(11).live, false, 'it is a finished file now')
  batch = run([{ type: 'finished', index: 1, videoId: 'v', url: 'https://youtu.be/v' }], batch)
  assert.equal(batch.units[1].stream, undefined)
  assert.deepEqual(batch.active, [])
})

test('a stream is only taken for a clip that is waiting and has no file yet', () => {
  const base = run([{ type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }])
  assert.equal(run([{ type: 'streamReady', index: 0, id: 'x' }], base).units[0].stream, undefined, 'it already has a file')
  assert.equal(run([{ type: 'streamReady', index: 9, id: 'x' }], base), base, 'unknown clip')
  const streaming = run([{ type: 'streamReady', index: 1, id: 'x' }], base)
  assert.equal(run([{ type: 'streamReady', index: 1, id: 'y' }], streaming).units[1].stream, 'x', 'the first one stays')
})

test('when the stream is lost the clip waits for its finished file, or is skipped if there is none', () => {
  const uploading = run([{ type: 'begin', plan: plan({ staged: true }) }, { type: 'streamReady', index: 0, id: 'j:0' }, { type: 'start', index: 0 }, { type: 'progress', index: 0, fraction: 0.4 }])
  const lost = run([{ type: 'failed', index: 0, failure: uploadFailure('stream-lost') }], uploading)
  assert.deepEqual(lost.active, [])
  assert.deepEqual(lost.units[0].state, { status: 'waiting' })
  assert.equal(lost.units[0].stream, undefined)
  assert.equal(nextUpload(lost), null, 'nothing to send until the finished file arrives')
  assert.equal(lost.pauses.youtube, undefined, 'losing a stream is not a daily-limit hold')
  assert.equal(nextUpload(run([{ type: 'saved', index: 0, path: 'a.mp4' }], lost)), 0, 'then it uploads from the file')
  assert.equal(run([{ type: 'exportEnded' }], lost).units[0].state.status, 'skipped', 'the export failed, so there is nothing to upload')
})

test('canceling a clip that is still being made forgets its stream and drops any file it later gets', () => {
  const waiting = run([{ type: 'begin', plan: plan({ staged: true }) }, { type: 'streamReady', index: 0, id: 'j:0' }])
  const canceled = run([{ type: 'cancel', indices: [0] }], waiting)
  assert.equal(canceled.units[0].stream, undefined)
  assert.equal(canceled.units[0].state.status, 'canceled')
  assert.equal(nextUpload(canceled), null)
  // The file may still arrive from the exporter; it is not attached to a canceled clip.
  assert.equal(run([{ type: 'saved', index: 0, path: 'a.mp4' }], canceled).units[0].path, undefined)
})

test('an upload that fails while the clip is being made can be retried once the file arrives', () => {
  const failed = run([{ type: 'begin', plan: plan({ staged: true }) }, { type: 'streamReady', index: 0, id: 'j:0' }, { type: 'start', index: 0 },
    { type: 'failed', index: 0, failure: uploadFailure('Couldn’t reach YouTube.') }])
  assert.equal(failed.units[0].state.status, 'failed')
  assert.equal(failed.units[0].stream, undefined)
  const arrived = run([{ type: 'saved', index: 0, path: 'a.mp4' }, { type: 'retry', indices: [0] }], failed)
  assert.equal(nextUpload(arrived), 0)
})

const both = (over = {}) => plan({ targets: [{ destination: 'youtube', channelId: 'UCone' }, { destination: 'tiktok', channelId: '-000abc' }], clipPublishAt: ['2026-12-01T17:00:00.000Z', null], ...over })

test('every file goes to every chosen account, with the same title and description', () => {
  const batch = run([{ type: 'begin', plan: both() }])
  assert.equal(batch.units.length, 4, '2 files × 2 accounts')
  assert.deepEqual(batch.units.map(unit => [unit.file, unit.destination]), [[0, 'youtube'], [0, 'tiktok'], [1, 'youtube'], [1, 'tiktok']])
  assert.deepEqual(batch.owners, [0, 0, 1, 1])
  assert.deepEqual(batch.units.map(unit => unit.title), ['Moon Tour', 'Moon Tour', 'Lava', 'Lava'])
  assert.equal(new Set(batch.units.map(unit => unit.description)).size, 1)
  assert.deepEqual(batch.targets.map(target => target.destination), ['youtube', 'tiktok'])
})

test('only the YouTube upload carries a go-public time, because TikTok cannot schedule', () => {
  const batch = run([{ type: 'begin', plan: both() }])
  assert.deepEqual(batch.units.slice(0, 2).map(unit => unit.publishAt), ['2026-12-01T17:00:00.000Z', null])
  assert.equal(uploadMetadata(batch, 0).privacy, 'private', 'scheduled YouTube video stays private until its time')
})

test('a saved file reaches every account’s upload, and every account starts on it at once', () => {
  let batch = run([{ type: 'begin', plan: both() }, { type: 'saved', index: 0, path: 'a.mp4' }])
  assert.deepEqual(batch.units.map(unit => unit.path), ['a.mp4', 'a.mp4', undefined, undefined])
  assert.equal(nextUpload(batch), 0)
  batch = run([{ type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'y', url: 'https://youtu.be/y' }], batch)
  assert.equal(nextUpload(batch), 1, 'then the same file goes to TikTok')
})

test('a clip shows every place it reached, and keeps going until all of them have it', () => {
  let batch = run([{ type: 'begin', plan: both({ owners: [0], clipIds: [10], clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null] }) }, { type: 'saved', index: 0, path: 'a.mp4' },
    { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'y', url: 'https://youtu.be/y' }])
  assert.equal(clipPublishStates(batch).get(10).status, 'uploading', 'TikTok still to go')
  batch = run([{ type: 'start', index: 1 }, { type: 'finished', index: 1, videoId: 'p', url: 'https://www.tiktok.com/tiktokstudio/content' }], batch)
  const state = clipPublishStates(batch).get(10)
  assert.equal(state.status, 'published')
  assert.deepEqual(state.places.map(place => place.destination), ['youtube', 'tiktok'])
  assert.equal(state.files, 1)
})

test('a daily limit on one service holds only that service', () => {
  let batch = run([{ type: 'begin', plan: both({ owners: [0], clipIds: [10], clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null] }) }, { type: 'saved', index: 0, path: 'a.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('quota') }])
  assert.ok(batch.pauses.youtube)
  assert.equal(batch.pauses.tiktok, undefined)
  assert.equal(nextUpload(batch), 1, 'TikTok carries on while YouTube is held')
  batch = run([{ type: 'start', index: 1 }, { type: 'finished', index: 1, videoId: 'p', url: 'u' }], batch)
  assert.equal(publishBusy(batch), false, 'nothing more can happen while YouTube is held')
  assert.equal(publishCounts(batch).failed, 1, 'the upload that hit the limit is shown as not done')
  assert.equal(nextUpload(batch), null)
})

test('files that are skipped are not counted as uploads, whichever account they were for', () => {
  const batch = run([{ type: 'begin', plan: both() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'exportEnded' }])
  assert.deepEqual(batch.units.map(unit => unit.state.status), ['waiting', 'waiting', 'skipped', 'skipped'])
  assert.equal(publishCounts(batch).total, 2)
})

test('a queue with several accounts is remembered and restored with each upload’s account and file', () => {
  const batch = run([{ type: 'begin', plan: both() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' }])
  const back = restorableBatch(serializeBatch(batch))
  assert.deepEqual(back.units.map(unit => [unit.file, unit.destination, unit.channelId]), batch.units.map(unit => [unit.file, unit.destination, unit.channelId]))
  assert.deepEqual(back.targets, batch.targets)
})

test('each account has its own progress for a clip that goes to several', () => {
  const batch = run([{ type: 'begin', plan: both({ owners: [0], clipIds: [10], clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null] }) }, { type: 'saved', index: 0, path: 'a.mp4' },
    { type: 'start', index: 0 }, { type: 'progress', index: 0, fraction: 0.6 }])
  const state = clipPublishStates(batch).get(10)
  assert.equal(state.status, 'uploading')
  assert.deepEqual(state.perTarget.map(entry => [entry.destination, entry.state.status]), [['youtube', 'uploading'], ['tiktok', 'waiting']])
  assert.equal(state.perTarget[0].state.fraction, 0.6, 'YouTube shows its own progress, not a blend with TikTok')
  assert.equal(clipPublishStates(run([{ type: 'begin', plan: plan() }])).get(10).perTarget, undefined, 'one account needs no breakdown')
})

test('counts are kept for each account separately', () => {
  const batch = run([{ type: 'begin', plan: both({ owners: [0], clipIds: [10], clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null] }) }, { type: 'saved', index: 0, path: 'a.mp4' },
    { type: 'start', index: 0 }, { type: 'finished', index: 0, videoId: 'y', url: 'u' }])
  assert.equal(publishCountsFor(batch, { destination: 'youtube', channelId: 'UCone' }).published, 1)
  assert.equal(publishCountsFor(batch, { destination: 'tiktok', channelId: '-000abc' }).published, 0)
  assert.equal(publishCountsFor(batch, { destination: 'tiktok', channelId: '-000abc' }).waiting, 1)
})

const three = (over = {}) => plan({ targets: [{ destination: 'youtube', channelId: 'UCone' }, { destination: 'youtube', channelId: 'UCtwo' }, { destination: 'tiktok', channelId: '-000abc' }], clipPublishAt: [null, null], ...over })

test('as soon as a file is ready, every account starts uploading it without waiting for the others', () => {
  let batch = run([{ type: 'begin', plan: three() }, { type: 'saved', index: 0, path: 'a.mp4' }])
  assert.deepEqual(nextUploads(batch), [0, 1, 2], 'two YouTube channels and a TikTok account all go at once')
  batch = run([{ type: 'start', index: 0 }, { type: 'start', index: 1 }, { type: 'start', index: 2 }], batch)
  assert.deepEqual(batch.active, [0, 1, 2])
  assert.deepEqual(batch.units.slice(0, 3).map(unit => unit.state.status), ['uploading', 'uploading', 'uploading'])
  assert.equal(publishBusy(batch), true)
})

test('one account sends a few files side by side and queues the rest, while the other accounts carry on', () => {
  const files = [0, 1, 2, 3, 4]
  const many = () => both({ owners: files, clipIds: files.map(id => 10 + id), clipTitles: files.map(String), clipDescriptions: files.map(() => ''), clipPublishAt: files.map(() => null) })
  let batch = run([{ type: 'begin', plan: many() }, ...files.map(index => ({ type: 'saved', index, path: `${index}.mp4` }))])
  // Units alternate YouTube, TikTok per file: 0,2,4,6,8 are YouTube; 1,3,5,7,9 are TikTok.
  assert.deepEqual(nextUploads(batch), [0, 1, 2, 3, 4, 5], 'three files at once to each account')
  batch = run(nextUploads(batch).map(index => ({ type: 'start', index })), batch)
  assert.deepEqual(nextUploads(batch), [], 'both accounts are full')
  assert.deepEqual(run([{ type: 'start', index: 6 }], batch), batch, 'YouTube cannot take a fourth file yet')
  // TikTok finishes one and takes the next while YouTube is still sending.
  batch = run([{ type: 'finished', index: 1, videoId: 'p', url: 'u' }], batch)
  assert.deepEqual(nextUploads(batch), [7])
})

test('TikTok’s full inbox holds only that account, and one failing account never stops the others', () => {
  const twoTikTok = plan({ targets: [{ destination: 'tiktok', channelId: '-000abc' }, { destination: 'tiktok', channelId: '-000def' }, { destination: 'youtube', channelId: 'UCone' }], clipPublishAt: [null, null] })
  let batch = run([{ type: 'begin', plan: twoTikTok }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'start', index: 1 }, { type: 'start', index: 2 }, { type: 'failed', index: 0, failure: uploadFailure('quota', 'tiktok') }])
  assert.deepEqual(Object.keys(batch.pauses), ['tiktok:-000abc'])
  assert.deepEqual(batch.active, [1, 2], 'the other TikTok account and YouTube keep uploading')
  // The next file reaches the second TikTok account and YouTube, but not the full inbox.
  assert.deepEqual(nextUploads(batch), [4, 5])
  batch = run([{ type: 'retry', indices: [0] }], batch)
  assert.deepEqual(batch.pauses, {}, 'trying again lifts the hold')
})

test('a failure or a daily limit for one account does not stop the others that are uploading', () => {
  let batch = run([{ type: 'begin', plan: three() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }, { type: 'start', index: 1 }, { type: 'start', index: 2 }])
  batch = run([{ type: 'failed', index: 0, failure: uploadFailure('quota') }], batch)
  assert.deepEqual(batch.active, [1, 2], 'the other two are still going')
  assert.deepEqual(batch.units.slice(1, 3).map(unit => unit.state.status), ['uploading', 'uploading'])
  assert.ok(batch.pauses.youtube)
  batch = run([{ type: 'progress', index: 2, fraction: 0.5 }], batch)
  assert.equal(batch.units[2].state.fraction, 0.5, 'progress is kept for each upload on its own')
})

test('canceling stops every upload in flight, not just one', () => {
  let batch = run([{ type: 'begin', plan: both() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'start', index: 0 }, { type: 'start', index: 1 }])
  batch = run([{ type: 'failed', index: 0, failure: { kind: 'canceled' } }, { type: 'failed', index: 1, failure: { kind: 'canceled' } }], batch)
  assert.deepEqual(batch.active, [])
  assert.deepEqual(batch.units.slice(0, 2).map(unit => unit.state.status), ['canceled', 'canceled'])
})

test('the assistant description is the default, below anything the person wrote', () => {
  assert.equal(resolveClipText('Moon', '', undefined, 'Rest wins. #sleep').description, 'Rest wins. #sleep')
  assert.equal(resolveClipText('Moon', 'Shared', undefined, 'Rest wins. #sleep').description, 'Shared')
  assert.equal(resolveClipText('Moon', '', { description: 'Mine' }, 'Rest wins. #sleep').description, 'Mine')
  assert.equal(resolveClipText('Moon', '  ', undefined, 'Rest wins.').customDescription, false)
})

test('scheduling excludes Meta even with saved selections and restores them for immediate posts', () => {
  const targets = [
    { destination: 'facebook', channelId: 'one' }, { destination: 'instagram', channelId: 'ig' },
    { destination: 'youtube', channelId: 'yt' }, { destination: 'facebook', channelId: 'two' },
  ]
  const dates = ['2030-12-01T17:00:00.000Z', '2030-12-02T17:00:00.000Z']
  assert.deepEqual(eligibleTargets(targets, true), [targets[2]])
  const batch = beginBatch(plan({ targets, clipPublishAt: dates }))
  assert.deepEqual(batch.targets, [targets[2]])
  assert.deepEqual(batch.units.map(unit => unit.publishAt), dates)
  assert.equal(beginBatch(plan({ targets: targets.slice(0, 2), clipPublishAt: dates })).units.length, 0)
  assert.deepEqual(eligibleTargets(targets, false), targets)
  assert.equal(beginBatch(plan({ targets })).units.length, 8)
})

test('resuming an old scheduled batch never posts Facebook or Instagram', () => {
  const batch = beginBatch(plan({ targets: [
    { destination: 'facebook', channelId: 'one' }, { destination: 'instagram', channelId: 'ig' },
    { destination: 'youtube', channelId: 'yt' },
  ] }))
  for (const unit of batch.units) {
    unit.path = 'clip.mp4'
    if (unit.destination !== 'instagram') unit.publishAt = '2030-12-01T17:00:00.000Z'
  }
  const restored = restorableBatch(serializeBatch(batch))
  assert.deepEqual(restored.targets, [{ destination: 'youtube', channelId: 'yt' }])
  assert.deepEqual(nextUploads(restored), [2, 5])
})

test('retrying every file restarts only the failed ones and leaves finished and running uploads alone', () => {
  let batch = run([
    { type: 'begin', plan: plan() }, { type: 'saved', index: 0, path: 'a.mp4' }, { type: 'saved', index: 1, path: 'b.mp4' },
    { type: 'start', index: 0 }, { type: 'failed', index: 0, failure: uploadFailure('nope') },
    { type: 'start', index: 1 },
  ])
  batch = run([{ type: 'retry', indices: batch.units.map((_, index) => index) }], batch)
  assert.equal(batch.units[0].state.status, 'waiting')
  assert.equal(batch.units[1].state.status, 'uploading')
})

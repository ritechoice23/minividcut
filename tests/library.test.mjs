import assert from 'node:assert/strict'
import test from 'node:test'
import {
  afterUndo, appliedVideos, formatBytes, joinPath, matchesVideo, longDuration, nameWithId, parseLibrary, parseLibraries,
  planLibrary, plannedRenames, undoPairs, uuidFromName,
} from '../src/library.ts'

const A = '3f2b8c1e-aa11-4c0d-9e55-0d9b6c1f7a42'
const B = 'a91d07c4-2b3c-4d5e-8f60-1a2b3c4d5e6f'
const scan = (relPath, extra = {}) => ({
  relPath, name: relPath.split('/').pop(), bytes: 10, modified: 1, duration: 60, width: 1920, height: 1080, ...extra,
})
const ids = (...list) => { let index = 0; return () => list[index++] }

test('the ID goes after the name and before the extension', () => {
  assert.equal(nameWithId('Opening keynote.mp4', A), `Opening keynote-${A}.mp4`)
  assert.equal(nameWithId('clip.final.mov', A), `clip.final-${A}.mov`)
  assert.equal(nameWithId('noext', A), `noext-${A}`)
})

test('very long names are shortened without losing the ID or extension', () => {
  const name = nameWithId(`${'x'.repeat(400)}.mp4`, A)
  assert.ok(name.length <= 255)
  assert.ok(name.endsWith(`-${A}.mp4`))
})

test('an ID written by the app is recognised, anything else is not', () => {
  assert.equal(uuidFromName(`Interview-${A.toUpperCase()}.mp4`), A)
  assert.equal(uuidFromName('Interview.mp4'), null)
  assert.equal(uuidFromName(`${A}-Interview.mp4`), null)
  assert.equal(uuidFromName(`Interview-${A}-copy.mp4`), null)
})

test('new files get an ID and a rename, in their own folder', () => {
  const plan = planLibrary([], [scan('Day 1/a.mp4'), scan('b.mov')], 'renamed', ids(A, B))
  assert.deepEqual(plannedRenames(plan), [
    { from: 'Day 1/a.mp4', to: `Day 1/a-${A}.mp4` },
    { from: 'b.mov', to: `b-${B}.mov` },
  ])
  assert.deepEqual(appliedVideos(plan).map(video => video.relPath), [`Day 1/a-${A}.mp4`, `b-${B}.mov`])
  assert.equal(plan.fresh[0].video.originalName, 'a.mp4')
})

test('rescanning keeps files that already have an ID and only renames new ones', () => {
  const first = planLibrary([], [scan('a.mp4')], 'renamed', ids(A))
  const existing = appliedVideos(first)
  const next = planLibrary(existing, [scan(`a-${A}.mp4`), scan('new.mp4')], 'renamed', ids(B))
  assert.deepEqual(next.known.map(video => video.uuid), [A])
  assert.deepEqual(plannedRenames(next), [{ from: 'new.mp4', to: `new-${B}.mp4` }])
})

test('a file that already carries an ID is adopted, but a repeated ID gets a new one', () => {
  const plan = planLibrary([], [scan(`a-${A}.mp4`), scan(`copy-${A}.mp4`)], 'renamed', ids(B))
  assert.deepEqual(plan.known.map(video => video.uuid), [A])
  assert.equal(plan.fresh[0].video.uuid, B)
})

test('index-only mode never produces a rename', () => {
  const plan = planLibrary([], [scan('a.mp4')], 'indexed', ids(A))
  assert.deepEqual(plannedRenames(plan), [])
  assert.equal(plan.fresh[0].video.relPath, 'a.mp4')
  const again = planLibrary(appliedVideos(plan), [scan('A.MP4')], 'indexed', ids(B))
  assert.deepEqual(again.known.map(video => video.uuid), [A])
})

test('undo reverses the log newest first and restores the index', () => {
  const log = [{ from: 'a.mp4', to: `a-${A}.mp4` }, { from: 'b.mp4', to: `b-${B}.mp4` }]
  assert.deepEqual(undoPairs(log), [{ from: `b-${B}.mp4`, to: 'b.mp4' }, { from: `a-${A}.mp4`, to: 'a.mp4' }])
  const videos = [{ uuid: A, relPath: `a-${A}.mp4` }, { uuid: B, relPath: 'untouched.mp4' }]
  assert.deepEqual(afterUndo(videos, log).map(video => video.relPath), ['a.mp4', 'untouched.mp4'])
})

test('saved libraries drop invalid and repeated videos', () => {
  const raw = JSON.stringify({
    id: 'lib-1', name: '  Trip  ', root: 'D:/Footage', mode: 'bogus', createdAt: 1, updatedAt: 2,
    videos: [{ uuid: A, relPath: 'a.mp4', duration: 5 }, { uuid: A, relPath: 'dup.mp4' }, { uuid: 'nope', relPath: 'x.mp4' }],
    renameLog: [{ from: 'a', to: 'b' }, { from: 1 }],
  })
  const library = parseLibrary(raw)
  assert.equal(library.name, 'Trip')
  assert.equal(library.mode, 'renamed')
  assert.equal(library.videos.length, 1)
  assert.deepEqual(library.renameLog, [{ from: 'a', to: 'b' }])
  assert.equal(parseLibrary('not json'), null)
  assert.equal(parseLibrary(JSON.stringify({ id: '../x', name: 'a', root: 'b' })), null)
})

test('the library list is newest first and ignores bad entries', () => {
  const list = parseLibraries(JSON.stringify([
    { id: 'a', name: 'Old', root: 'x', updatedAt: 1 }, { id: 'b', name: 'New', root: 'y', updatedAt: 5 },
    { id: 'a', name: 'Repeat', root: 'z' }, { id: 'c', name: '', root: 'q' },
  ]))
  assert.deepEqual(list.map(item => item.name), ['New', 'Old'])
})

test('sizes, durations and paths read naturally', () => {
  assert.equal(formatBytes(38e9), '38 GB')
  assert.equal(formatBytes(1.5e9), '1.5 GB')
  assert.equal(longDuration(6 * 3600 + 41 * 60), '6h 41m')
  assert.equal(longDuration(48 * 60 + 5), '48m')
  assert.equal(joinPath('D:\\Footage\\', 'Day 1/a.mp4'), 'D:\\Footage\\Day 1\\a.mp4')
  assert.equal(joinPath('/home/me', 'a.mp4'), '/home/me/a.mp4')
})

test('transcript progress is kept through a rescan and only unfinished videos are queued', async () => {
  const { needsTranscript, transcribedCount, withTranscript } = await import('../src/library.ts')
  const first = planLibrary([], [scan('a.mp4'), scan('b.mp4'), scan('c.mp4')], 'indexed', ids(A, B, 'c3d4e5f6-0000-4000-8000-000000000001'))
  let videos = appliedVideos(first)
  videos = withTranscript(videos, A, 'done')
  videos = withTranscript(videos, B, 'failed')
  assert.deepEqual(needsTranscript(videos).map(video => video.relPath), ['b.mp4', 'c.mp4'])
  assert.equal(transcribedCount(withTranscript(videos, B, 'nospeech')), 2)
  const again = planLibrary(videos, [scan('a.mp4'), scan('b.mp4')], 'indexed', ids('x'))
  assert.equal(again.known.find(video => video.uuid === A).transcript, 'done')
  const saved = parseLibrary(JSON.stringify({ id: 'l', name: 'n', root: 'r', videos: [{ uuid: A, relPath: 'a.mp4', transcript: 'done' }, { uuid: B, relPath: 'b.mp4', transcript: 'bogus' }] }))
  assert.deepEqual(saved.videos.map(video => video.transcript), ['done', undefined])
})

test('waiting shots survive a rescan, load back from storage, and clear once handed over', async () => {
  const { withShots, withoutShots, waitingShots } = await import('../src/library.ts')
  const first = planLibrary([], [scan('a.mp4'), scan('b.mp4')], 'indexed', ids(A, B))
  let videos = withShots(appliedVideos(first), A, [{ start: 1, end: 9, text: 'x', reason: 'why', score: 8 }])
  assert.equal(waitingShots(videos), 1)
  const again = planLibrary(videos, [scan('a.mp4'), scan('b.mp4')], 'indexed', ids('x'))
  assert.equal(again.known.find(video => video.uuid === A).shots.length, 1)
  const saved = parseLibrary(JSON.stringify({ id: 'l', name: 'n', root: 'r', videos: [
    { uuid: A, relPath: 'a.mp4', shots: [{ start: 2, end: 6, text: 't' }, { start: 9, end: 3, text: 'backwards' }, 'junk'] },
  ] }))
  assert.deepEqual(saved.videos[0].shots, [{ start: 2, end: 6, text: 't' }])
  videos = withoutShots(videos, A)
  assert.equal(waitingShots(videos), 0)
  assert.equal('shots' in videos.find(video => video.uuid === A), false)
})

test('folder search matches the original name, path and stable ID', () => {
  const [video] = appliedVideos(planLibrary([], [scan('Day 1/Interview.mp4')], 'renamed', ids(A)))
  assert.ok(matchesVideo(video, '  INTERVIEW.mp4 '))
  assert.ok(matchesVideo(video, 'day 1/'))
  assert.ok(matchesVideo(video, A.slice(0, 8)))
  assert.equal(matchesVideo(video, 'other'), false)
})

test('rescans keep the display name and invalidate stale transcript and shots on replacement', () => {
  const [video] = appliedVideos(planLibrary([], [scan('Interview.mp4')], 'renamed', ids(A)))
  const saved = { ...video, transcript: 'done', shots: [{ start: 1, end: 2 }] }
  const [updated] = appliedVideos(planLibrary([saved], [scan(video.relPath, { modified: 9 })], 'renamed'))
  assert.equal(updated.originalName, 'Interview.mp4')
  assert.equal(updated.transcript, undefined)
  assert.equal(updated.shots, undefined)
})

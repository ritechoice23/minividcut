import assert from 'node:assert/strict'
import test from 'node:test'
import { planExportBatch, prepareExportClip, skippedNotice } from '../src/clips/export-batch.ts'
import { colorSteps } from '../src/clip-color.ts'

const kept = [{ start: 0, end: 5 }, { start: 8, end: 20 }]
const input = over => ({
  clips: [], picked: [], includeWhole: false, keptRanges: [{ start: 0, end: 20 }], hasKeptEdit: false,
  duration: 20, range: { start: 2, end: 12 }, activeCaptions: undefined, rangeCaptions: undefined, design: undefined, ...over,
})
const context = over => ({
  clips: [{ id: 7, start: 2, end: 12, title: 'Hook' }], projectMusic: null, projectBookends: {},
  fileNameParts: { video: false, number: false, title: true }, baseName: 'talk', ...over,
})

test('with clips, only the picked clips are exported, each as its own file', () => {
  const clips = [{ id: 1, start: 0, end: 4 }, { id: 2, start: 6, end: 9 }]
  const plan = planExportBatch(input({ clips, picked: [clips[1]] }))
  assert.deepEqual(plan.batch, [clips[1]])
  assert.deepEqual(plan.skipped, [])
  assert.equal(plan.joined(clips[1]), false)
})

test('with no clips, the marked range is exported only when asked', () => {
  const captions = { cues: [], style: {} }
  assert.equal(planExportBatch(input({})), null)
  const plan = planExportBatch(input({ includeWhole: true, activeCaptions: captions }))
  assert.deepEqual(plan.batch, [{ start: 2, end: 12, id: 0, captions, design: undefined }])
  assert.equal(plan.joined(plan.batch[0]), false)
})

test('a video with footage deleted exports as one joined file of what is kept', () => {
  const plan = planExportBatch(input({ includeWhole: true, keptRanges: kept, hasKeptEdit: true }))
  assert.deepEqual(plan.batch, [{ id: 0, start: 0, end: 17, segments: kept, title: 'Edited video', captions: undefined, design: undefined }])
  assert.equal(plan.joined(plan.batch[0]), true)
})

test('clips inside deleted footage are left out, and clips across a deletion close up', () => {
  const clips = [{ id: 1, start: 6, end: 7, title: 'Gone' }, { id: 2, start: 0, end: 4 }, { id: 3, start: 3, end: 10, title: 'Across' }]
  const plan = planExportBatch(input({ clips, picked: clips, keptRanges: kept, hasKeptEdit: true }))
  assert.deepEqual(plan.skipped, ['Gone'])
  assert.deepEqual(plan.batch.map(clip => clip.id), [2, 3])
  assert.deepEqual(plan.batch[1].segments, [{ start: 3, end: 5 }, { start: 8, end: 10 }])
  assert.deepEqual(plan.batch.map(plan.joined), [false, true])
})

test('nothing is exported when every picked clip is inside deleted footage', () => {
  const clips = [{ id: 1, start: 6, end: 7, title: 'Gone' }]
  assert.equal(planExportBatch(input({ clips, picked: clips, keptRanges: kept, hasKeptEdit: true })), null)
})

test('the notice names what was left out, in the right number', () => {
  assert.equal(skippedNotice([]), '')
  assert.equal(skippedNotice(['Gone']), 'Gone is entirely inside deleted video, so it was left out.')
  assert.equal(skippedNotice(['A', 'B']), 'A, B are entirely inside deleted video, so they were left out.')
})

test('a plain clip goes to the export command with only what it needs', () => {
  const clip = context().clips[0]
  assert.deepEqual(prepareExportClip(clip, {}, false, context()),
    { start: 2, end: 12, title: 'Hook', music: null, bookends: { intro: undefined, outro: undefined }, segments: undefined, color: [] })
})

test('speed, colour, joined parts, pictures and file name all reach the export command', () => {
  const clip = { id: 7, start: 2, end: 12, title: 'Hook', rate: 2, color: { brightness: 20 }, segments: [{ start: 2, end: 5 }, { start: 8, end: 12 }] }
  const prepared = prepareExportClip(clip, { captionOverlay: 'c1', designOverlay: 'd1' }, true,
    context({ fileNameParts: { video: true, number: true, title: true } }))
  assert.equal(prepared.title, 'talk - 01 - Hook')
  assert.equal(prepared.captionOverlay, 'c1')
  assert.equal(prepared.designOverlay, 'd1')
  assert.equal(prepared.rate, 2)
  assert.deepEqual(prepared.segments, clip.segments)
  assert.notDeepEqual(prepared.color, [])
  assert.deepEqual(prepared.color, colorSteps(clip))
})

test('a clip uses the project music and intro unless it has its own', () => {
  const track = { kind: 'library', id: 'calm' }
  const projectMusic = { track, volume: 40 }
  const projectBookends = { intro: { path: 'intro.mp4', duration: 2 } }
  const clip = context().clips[0]
  const shared = prepareExportClip(clip, {}, false, context({ projectMusic, projectBookends }))
  assert.deepEqual(shared.music, projectMusic)
  assert.deepEqual(shared.bookends.intro, projectBookends.intro)
  const own = { track: { kind: 'library', id: 'bright' }, volume: 70 }
  assert.deepEqual(prepareExportClip({ ...clip, music: own }, {}, false, context({ projectMusic })).music, own)
  assert.equal(prepareExportClip({ ...clip, music: null }, {}, false, context({ projectMusic })).music, null)
})

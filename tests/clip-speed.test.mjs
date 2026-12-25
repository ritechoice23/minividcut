import assert from 'node:assert/strict'
import test from 'node:test'
import { atClipSpeed, captionsAtSpeed, clipRate, outputSeconds, rateLabel, scaleCaptions, withRate, CLIP_SPEEDS } from '../src/clip-speed.ts'
import { parseDraft } from '../src/clip-draft.ts'
import { exportedCues } from '../src/clip-subtitles.ts'

const style = { preset: 'classic', position: 'bottom', size: 'medium' }
const cue = (start, end, text, words) => ({ start, end, text, ...(words ? { words } : {}) })

test('a clip with no speed, or an unusable one, plays at normal speed', () => {
  for (const rate of [undefined, null, 'fast', NaN, Infinity, 0, -1, 0.1, 5]) assert.equal(clipRate({ rate }), 1, String(rate))
  assert.equal(clipRate(null), 1)
  assert.equal(clipRate({ rate: 2 }), 2)
  assert.equal(clipRate({ rate: 0.25 }), 0.25)
  assert.equal(clipRate({ rate: 4 }), 4)
})

test('the exported length is the range divided by the speed', () => {
  assert.equal(outputSeconds({ start: 10, end: 40 }, { rate: 2 }), 15)
  assert.equal(outputSeconds({ start: 10, end: 40 }, { rate: 0.5 }), 60)
  assert.equal(outputSeconds({ start: 10, end: 40 }, {}), 30)
  assert.equal(outputSeconds({ start: 40, end: 10 }, { rate: 2 }), 0)
})

test('normal speed is stored as no field, so old and new projects match', () => {
  const clip = { id: 1, start: 0, end: 10, title: 'x' }
  assert.deepEqual(withRate(clip, 1), clip)
  assert.equal('rate' in withRate({ ...clip, rate: 2 }, 1), false)
  assert.equal(withRate(clip, 2).rate, 2)
  assert.equal(withRate(clip, 99).rate, 4)
  assert.equal(withRate(clip, 0.01).rate, 0.25)
  assert.equal(withRate(clip, NaN).rate, undefined)
  assert.equal(withRate(clip, 1.333).rate, 1.33)
  assert.equal(clip.rate, undefined, 'the original clip is not changed')
})

test('every preset is a speed the clip accepts', () => {
  for (const rate of CLIP_SPEEDS) assert.equal(clipRate({ rate }), rate)
  assert.ok(CLIP_SPEEDS.includes(1))
})

test('captions are moved onto the sped file, words included, and the style is kept', () => {
  const track = { style, cues: [cue(2, 4, 'a b', [{ start: 2, end: 3, text: 'a' }, { start: 3, end: 4, text: 'b' }]), cue(6, 8, 'c')] }
  const fast = scaleCaptions(track, 2)
  assert.deepEqual(fast.cues.map(c => [c.start, c.end]), [[1, 2], [3, 4]])
  assert.deepEqual(fast.cues[0].words.map(w => [w.start, w.end]), [[1, 1.5], [1.5, 2]])
  assert.equal(fast.style, track.style)
  assert.deepEqual(scaleCaptions(track, 0.5).cues.map(c => [c.start, c.end]), [[4, 8], [12, 16]])
  assert.equal(scaleCaptions(track, 1), track)
  assert.equal(scaleCaptions(undefined, 2), undefined)
  assert.equal(track.cues[0].start, 2, 'the original is not changed')
})

test('saved caption files follow the speed of the exported clip', () => {
  const clip = { id: 1, start: 20, end: 40, rate: 2, captions: { style, cues: [cue(21, 23, 'one'), cue(30, 34, 'two')] } }
  const cues = exportedCues(clip, [{ start: 0, end: 100 }], 100, false)
  assert.deepEqual(cues.map(c => [c.start, c.end, c.text]), [[0.5, 1.5, 'one'], [5, 7, 'two']])
})

test('speed survives loading a saved project', () => {
  const draft = parseDraft(JSON.stringify({
    version: 2, source: { path: 'a.mp4', duration: 100 }, range: { start: 0, end: 100 }, sections: [],
    clips: [{ id: 1, start: 10, end: 20, rate: 2 }, { id: 2, start: 30, end: 40 }],
  }))
  assert.equal(draft.clips[0].rate, 2)
  assert.equal('rate' in draft.clips[1], false)
})

test('labels read as a person would say them', () => {
  assert.equal(rateLabel(2), '2×')
  assert.equal(rateLabel(0.5), '0.5×')
  assert.equal(rateLabel(1.25), '1.25×')
})

test('only the footage of a sped-up clip plays at its speed, and footage at one speed stays in one part', () => {
  const fast = { id: 1, start: 10, end: 20, rate: 2 }
  assert.deepEqual(atClipSpeed([{ start: 0, end: 30 }], [fast]),
    [{ start: 0, end: 10 }, { start: 10, end: 20, rate: 2 }, { start: 20, end: 30 }])
  assert.deepEqual(atClipSpeed([{ start: 10, end: 12 }, { start: 15, end: 20 }], [fast]),
    [{ start: 10, end: 12, rate: 2 }, { start: 15, end: 20, rate: 2 }])
  const normal = { id: 2, start: 20, end: 30 }
  assert.deepEqual(atClipSpeed([{ start: 5, end: 30 }], [normal]), [{ start: 5, end: 30 }])
  assert.deepEqual(atClipSpeed([{ start: 20, end: 30 }], [fast, normal]), [{ start: 20, end: 30 }])
})

test('captions follow parts that play at different speeds', () => {
  const track = { style, cues: [cue(1, 3, 'a b', [{ start: 1, end: 2, text: 'a' }, { start: 2, end: 3, text: 'b' }])] }
  const parts = [{ start: 10, end: 12, rate: 2 }, { start: 20, end: 24, rate: 0.5 }]
  const moved = captionsAtSpeed(track, parts)
  assert.deepEqual([moved.cues[0].start, moved.cues[0].end], [0.5, 3])
  assert.deepEqual(moved.cues[0].words.map(w => [w.start, w.end]), [[0.5, 1], [1, 3]])
  assert.equal(captionsAtSpeed(track, [{ start: 0, end: 4 }]), track)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCompositionPlan, layerState, mainClockTime, outroLayerState, overlapFrames, planSourceTime, sourceToPlanTime } from '../src/sequence-plan.ts'

const base = {
  path: 'source.mp4',
  range: { start: 10, end: 12 },
  format: 'landscape', framing: 'fill', position: { x: 50, y: 50 },
  music: null, musicPath: '', muted: false,
  media: {
    'intro.mp4': { image: false, duration: 2 },
    'outro.png': { image: true, duration: 1 },
  },
}

test('cut bookends concatenate without overlap', () => {
  const plan = buildCompositionPlan({ ...base, bookends: {
    intro: { path: 'intro.mp4', name: 'intro', transition: 'cut' },
    outro: { path: 'outro.png', name: 'outro', transition: 'cut', duration: 1 },
  } })
  assert.equal(plan.total, 5)
  assert.equal(plan.main.start, 2)
  assert.equal(plan.outro.start, 4)
  assert.equal(plan.intro.overlap, 0)
  assert.equal(plan.outro.overlap, 0)
})

test('fades use the same 15-frame cap and joined-length math as ffmpeg', () => {
  const plan = buildCompositionPlan({ ...base, bookends: {
    intro: { path: 'intro.mp4', name: 'intro', transition: 'fade' },
    outro: { path: 'outro.png', name: 'outro', transition: 'fade', duration: 1 },
  } })
  assert.equal(overlapFrames('fade', 60, 60), 15)
  assert.equal(plan.intro.overlap, 0.5)
  // 60 + 60 - 15 = 105 frames for the joined intro+main, so the outro
  // overlap is capped by its own 30 frames, not by the joined length.
  assert.equal(plan.outro.overlap, 0.5)
  assert.equal(Math.round(plan.total * 30), 60 + 60 - 15 + 30 - 15)
  assert.equal(plan.main.start, 1.5)
  assert.equal(plan.outro.start, 3)
})

test('a long transition is capped at half the shorter segment', () => {
  const plan = buildCompositionPlan({ ...base, range: { start: 0, end: 0.2 },
    bookends: { intro: { path: 'intro.mp4', name: 'intro', transition: 'slide' } } })
  assert.equal(plan.intro.overlap, 0.1) // min(15, 30, 3) frames
})

test('a clip with internal cuts previews its segments back to back', () => {
  const plan = buildCompositionPlan({ ...base, range: { start: 10, end: 14 },
    segments: [{ start: 10, end: 12 }, { start: 13, end: 14 }], bookends: {} })
  assert.equal(plan.total, 3)
  assert.deepEqual(plan.main.segments, [
    { start: 0, sourceStart: 10, length: 2, rate: 1 },
    { start: 2, sourceStart: 13, length: 1, rate: 1 },
  ])
  assert.equal(layerState('main', plan, 1.5).local, 11.5)
  assert.equal(layerState('main', plan, 2.5).local, 13.5, 'playback jumps over the removed middle')
})

test('preview caption times follow kept footage independently of bookends', () => {
  const plan = buildCompositionPlan({ ...base, range: { start: 10, end: 13 },
    segments: [{ start: 10, end: 11 }, { start: 12, end: 13 }],
    bookends: { intro: { path: 'intro.mp4', name: 'Intro', transition: 'fade' } },
    captions: { style: { preset: 'classic' }, cues: [{ start: 10, end: 13, text: 'we um won',
      words: ['we', 'um', 'won'].map((text, index) => ({ start: 10 + index, end: 11 + index, text })),
    }] },
  })
  assert.equal(plan.main.start, 1.5)
  assert.deepEqual(plan.captions.cues.map(({ start, end, text }) => [start, end, text]),
    [[0, 1, 'we'], [1, 2, 'won']])
})

test('the preview playhead reaches the end of the last kept segment before the outro', () => {
  const plan = buildCompositionPlan({
    ...base, range: { start: 10, end: 14 }, segments: [{ start: 10, end: 12 }, { start: 13, end: 14 }],
    bookends: {
      intro: { path: 'intro.mp4', name: 'Intro', transition: 'cut' },
      outro: { path: 'outro.png', name: 'Outro', transition: 'cut' },
    },
  })
  assert.equal(planSourceTime(plan, 0), 10)
  assert.equal(planSourceTime(plan, 4.5), 13.5)
  assert.equal(planSourceTime(plan, plan.outro.start), 14)
  assert.equal(planSourceTime(plan, plan.total), 14)
})

test('seeking by source time starts at the clicked position, including bookends', () => {
  const plain = buildCompositionPlan({ ...base, range: { start: 0, end: 12 }, bookends: {} })
  assert.equal(sourceToPlanTime(plain, 2.2), 2.2)

  const withIntro = buildCompositionPlan({ ...base, range: { start: 0, end: 12 }, bookends: {
    intro: { path: 'intro.mp4', name: 'intro', transition: 'cut' },
  } })
  assert.equal(withIntro.main.start, 2)
  assert.equal(sourceToPlanTime(withIntro, 2.2), 4.2)
  assert.equal(sourceToPlanTime(withIntro, 0), 0, 'clicking the very start still plays the intro')

  const cut = buildCompositionPlan({ ...base, range: { start: 0, end: 12 },
    segments: [{ start: 0, end: 4 }, { start: 8, end: 12 }], bookends: {} })
  assert.equal(sourceToPlanTime(cut, 2), 2)
  assert.equal(sourceToPlanTime(cut, 6), 4, 'a removed time seeks to the join')
  assert.equal(sourceToPlanTime(cut, 9), 5)
  assert.equal(mainClockTime(cut, 5, 9), 5, 'later kept footage uses its own source offset')
  assert.equal(mainClockTime(cut, 4, 3.99), undefined, 'the old segment cannot hold playback at the join')
  assert.equal(sourceToPlanTime(cut, 12), 8)
})

test('layer states expose crossfade alpha, slide travel and source-local time', () => {
  const plan = buildCompositionPlan({ ...base, bookends: {
    intro: { path: 'intro.mp4', name: 'intro', transition: 'fade' },
    outro: { path: 'outro.png', name: 'outro', transition: 'slide', duration: 1 },
  } })
  assert.equal(layerState(plan.intro, plan, 1).alpha, 1)
  assert.equal(layerState(plan.intro, plan, 1.75).alpha, 0.5)
  assert.equal(layerState(plan.intro, plan, 2).active, false)
  const main = layerState('main', plan, 1.75)
  assert.equal(main.active, true)
  assert.ok(Math.abs(main.local - 10.25) < 0.00001)
  assert.equal(main.alpha, 0.5)
  assert.equal(outroLayerState(plan, 3.25).alpha, 0.5)
  assert.equal(outroLayerState(plan, 3.25).slide, 50)
  assert.equal(outroLayerState(plan, 3).slide, 100)
})

test('a sped-up clip previews as long as its exported file, and its clock maps both ways', () => {
  const plan = buildCompositionPlan({ ...base, bookends: { intro: { path: 'intro.mp4', name: 'intro', transition: 'cut' } },
    segments: [{ start: 10, end: 14, rate: 2 }, { start: 20, end: 21, rate: 0.5 }] })
  assert.equal(plan.main.start, 2)
  assert.equal(plan.main.length, 4)
  assert.equal(plan.total, 6)
  // One second into the first part is two seconds of footage; one second into the second is half of one.
  assert.equal(layerState('main', plan, 3).local, 12)
  assert.equal(layerState('main', plan, 5).local, 20.5)
  for (const time of [2.5, 3, 4.5, 5.5]) {
    const source = planSourceTime(plan, time)
    assert.equal(sourceToPlanTime(plan, source), time)
    assert.equal(mainClockTime(plan, time, source), time)
  }
  assert.equal(planSourceTime(plan, 6), 21)
})

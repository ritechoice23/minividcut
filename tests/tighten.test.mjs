import assert from 'node:assert/strict'
import test from 'node:test'
import { cutTotal, DEFAULT_TIGHTEN, findCuts, findMatches, isFiller, isWholeCaption, MAX_CUTS, removeCuts, selectionSpan, wordsIn } from '../src/tighten.ts'

import { prepareClipExport } from '../src/clip-export.ts'
import { withSegments } from '../src/clip.ts'

const cue = (words) => ({
  start: words[0][1], end: words.at(-1)[2], text: words.map(w => w[0]).join(' '),
  words: words.map(([text, start, end]) => ({ text, start, end })),
})
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)

test('fillers are recognised but real words are not', () => {
  for (const word of ['um', 'Umm', 'uh', 'uhh,', 'er', 'erm', 'ah', 'hmm', 'mm', '…um…']) assert.equal(isFiller(word), true, word)
  for (const word of ['I', 'umbrella', 'her', 'ahead', 'mother', 'hum', 'human']) assert.equal(isFiller(word), false, word)
})

test('a long pause is cut down, leaving a short breath on both sides', () => {
  const cues = [cue([['Hello', 0, 0.4], ['there', 0.5, 0.9], ['friends', 3.0, 3.5]])]
  const cuts = findCuts(cues, { start: 0, end: 3.5 })
  assert.equal(cuts.length, 1)
  near(cuts[0].start, 0.9 + 0.125)
  near(cuts[0].end, 3.0 - 0.125)
})

test('ordinary pauses between words stay', () => {
  const cues = [cue([['one', 0, 0.3], ['two', 0.8, 1.1], ['three', 1.6, 2.0]])]
  assert.deepEqual(findCuts(cues, { start: 0, end: 2.0 }), [])
})

test('silence at the start and end of a clip is trimmed', () => {
  const cues = [cue([['Right', 2.0, 2.4], ['now', 2.5, 2.9]])]
  const cuts = findCuts(cues, { start: 0, end: 5 })
  assert.equal(cuts.length, 2)
  assert.deepEqual(cuts[0].start, 0)
  near(cuts[0].end, 2.0 - 0.125)
  near(cuts[1].start, 2.9 + 0.125)
  assert.equal(cuts[1].end, 5)
})

test('a filler word is cut, and its neighbours stay', () => {
  const cues = [cue([['So', 0, 0.2], ['um', 0.3, 0.7], ['yes', 0.8, 1.1]])]
  const cuts = findCuts(cues, { start: 0, end: 1.1 })
  assert.deepEqual(cuts, [{ start: 0.3, end: 0.7 }])
  assert.deepEqual(findCuts(cues, { start: 0, end: 1.1 }, { ...DEFAULT_TIGHTEN, fillers: false }), [])
})

test('a filler beside a pause becomes one cut', () => {
  const cues = [cue([['Well', 0, 0.3], ['uh', 1.2, 1.5], ['okay', 2.5, 2.9]])]
  const cuts = findCuts(cues, { start: 0, end: 2.9 })
  assert.equal(cuts.length, 1)
  near(cuts[0].start, 0.3 + 0.125)
  near(cuts[0].end, 2.5 - 0.125)
})

test('without heard words nothing is cut, and only words inside the range count', () => {
  assert.deepEqual(findCuts([], { start: 0, end: 10 }), [])
  const cues = [cue([['a', 0, 0.2], ['b', 5, 5.2]])]
  assert.deepEqual(wordsIn(cues, { start: 4, end: 6 }).map(word => word.text), ['b'])
  assert.deepEqual(findCuts(cues, { start: 4.9, end: 5.4 }), [])
})

test('cuts shorter than a visible jump are dropped', () => {
  const cues = [cue([['a', 0, 0.3], ['b', 1.0, 1.3]])]
  assert.deepEqual(findCuts(cues, { start: 0, end: 1.3 }, { minPause: 0.5, keepPause: 0.6, fillers: false }), [])
})

test('cuts come out of a clip’s ranges, even one made of several', () => {
  const ranges = removeCuts([{ start: 0, end: 4 }, { start: 10, end: 12 }], [{ start: 1, end: 2 }, { start: 3.5, end: 11 }])
  assert.deepEqual(ranges, [{ start: 0, end: 1 }, { start: 2, end: 3.5 }, { start: 11, end: 12 }])
  near(cutTotal([{ start: 1, end: 2 }, { start: 3, end: 3.5 }]), 1.5)
})

test('a clip is never cut into more pieces than the exporter should open at once', () => {
  const words = Array.from({ length: 100 }, (_, index) => ['w', index * 2, index * 2 + 0.2])
  const cuts = findCuts([cue(words)], { start: 0, end: 200 })
  assert.equal(cuts.length, MAX_CUTS)
  assert.ok(cuts.every((cut, index) => index === 0 || cuts[index - 1].start < cut.start))
})

test('ten tightened clips with 55 retained pieces export as ten joined timelines', () => {
  const clips = Array.from({ length: 10 }, (_, id) => {
    const start = id * 20
    const end = start + 18
    const cuts = Array.from({ length: 4 + id % 2 }, (_, i) => ({
      start: start + 1 + i * 3, end: start + 2 + i * 3,
    }))
    return withSegments({ id: id + 1, start, end }, removeCuts([{ start, end }], cuts), 200)
  })
  assert.equal(clips.flatMap(clip => clip.segments).length, 55)
  const outputs = clips.map(clip => prepareClipExport(clip, [], 200, false))
  for (const [index, output] of outputs.entries()) {
    assert.equal(output.joined, true)
    assert.equal(output.clip.start, 0)
    assert.equal(output.clip.end, 14 - index % 2)
    assert.deepEqual(output.clip.segments, clips[index].segments)
  }
})

test('the Tighten button text is recognised and never needs an assistant', async () => {
  const { isTightenRequest } = await import('../src/tighten.ts')
  for (const text of ['Tighten this edit', 'tighten', 'Tighten the video please', ' tighten up this edit. ']) assert.equal(isTightenRequest(text), true, text)
  for (const text of ['Tighten the intro only', 'make it tighter', 'tighten and add captions']) assert.equal(isTightenRequest(text), false, text)
})

test('a caption without word timings is told apart from a single word', () => {
  assert.equal(isWholeCaption({ text: 'Second caption.', start: 3.53, end: 5.53 }), true)
  assert.equal(isWholeCaption({ text: ' caption. ', start: 3.53, end: 5.53 }), false)
})

test('searching lists every match in order and nothing for a blank search', () => {
  const words = ['Timing', 'is', 'good', 'timing', 'again'].map((text, i) => ({ text, start: i, end: i + 1 }))
  assert.deepEqual(findMatches(words, ' TIMING '), [0, 3])
  assert.deepEqual(findMatches(words, 'zzz'), [])
  assert.deepEqual(findMatches(words, '   '), [])
})

test('the stretch a selection removes runs from its first word to its last, either way round', () => {
  const words = [{ text: 'a', start: 1, end: 2 }, { text: 'b', start: 3, end: 4 }, { text: 'c', start: 5, end: 6 }]
  assert.deepEqual(selectionSpan(words, 2, 0), { start: 1, end: 6 })
  assert.deepEqual(selectionSpan(words, 1, 1), { start: 3, end: 4 })
  assert.equal(selectionSpan(words, 0, 9), null)
})

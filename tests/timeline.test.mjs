import assert from 'node:assert/strict'
import test from 'node:test'
import { labelRows, panTimeline, snapTime, timelineFrames, timelineOverlaps, timelineWindow, zoomAround, zoomTimeline, timelineTime, visibleWords } from '../src/timeline.ts'
import { extendReadyFootage } from '../src/timeline.ts'

test('growing ready footage preserves cuts and gaps but extends the untouched selection', () => {
  const selection = { start: 0, end: 10 }
  assert.deepEqual(extendReadyFootage(selection, [selection], 10, 25), {
    range: { start: 0, end: 25 }, keptRanges: [{ start: 0, end: 25 }],
  })
  const trimmed = { start: 4, end: 8 }
  assert.deepEqual(extendReadyFootage(trimmed, [trimmed], 10, 25), {
    range: trimmed, keptRanges: [trimmed, { start: 10, end: 25 }],
  })
})

test('marks shared coverage without treating adjacent clips as overlapping', () => {
  assert.deepEqual(timelineOverlaps([
    { start: 8, end: 15 }, { start: 0, end: 10 }, { start: 9, end: 12 }, { start: 15, end: 20 },
  ]), [{ start: 8, end: 12 }])
})

test('stacks a clip nested inside a longer one onto its own label row', () => {
  const rows = labelRows([
    { id: 2, ranges: [{ start: 20, end: 30 }] },
    { id: 1, ranges: [{ start: 0, end: 60 }] },
    { id: 3, ranges: [{ start: 60, end: 70 }] },
    { id: 4, ranges: [{ start: 25, end: 28 }] },
  ])
  assert.equal(rows.get(1), 0)
  assert.equal(rows.get(2), 1)
  assert.equal(rows.get(4), 2)
  assert.equal(rows.get(3), 0, 'a clip that only touches the long one stays on the bottom row')
})

test('caps label rows and treats a cut clip as occupying every part', () => {
  const crowded = labelRows([1, 2, 3, 4, 5].map(id => ({ id, ranges: [{ start: 0, end: 10 }] })), 3)
  assert.deepEqual([...crowded.values()], [0, 1, 2, 2, 2])
  const cut = labelRows([
    { id: 1, ranges: [{ start: 0, end: 5 }, { start: 20, end: 25 }] },
    { id: 2, ranges: [{ start: 10, end: 15 }] },
    { id: 3, ranges: [{ start: 22, end: 24 }] },
  ])
  assert.equal(cut.get(2), 0, 'fits in the gap of the cut clip')
  assert.equal(cut.get(3), 1)
})

test('keeps frame times anchored as the zoomed viewport pans', () => {
  const first = timelineFrames(120, 4, 30)
  const next = timelineFrames(120, 4, 31)
  assert.equal(first[0].time, next[0].time)
  assert.equal(first[0].left, 0)
  assert.ok(next[0].left < 0)
  assert.ok(timelineFrames(120, 4, 90).every(frame => frame.time < 120))
})

test('centers the zoom on the playhead and clamps to the video ends', () => {
  assert.equal(zoomTimeline(120, 4, 60), 45)
  assert.equal(zoomTimeline(120, 4, 118), 90)
  assert.equal(zoomTimeline(120, 4, 2), 0)
  assert.deepEqual(timelineWindow(120, 1, 45), { start: 0, end: 120, span: 120, maxStart: 0 })
})

test('maps pointer coordinates to time within the visible interval', () => {
  assert.equal(timelineTime(45, 30, 0.5), 60)
  assert.equal(timelineTime(45, 30, -1), 45)
  assert.equal(timelineTime(45, 30, 2), 75)
})

test('zoom keeps the time under the cursor in place and clamps at both ends', () => {
  assert.equal(zoomAround(120, 4, 45, 0.5), 30)
  assert.equal(zoomAround(120, 4, 45, 0), 45)
  assert.equal(zoomAround(120, 4, 45, 1), 15)
  assert.equal(zoomAround(120, 4, 118, 0.5), 90)
  assert.equal(zoomAround(120, 4, 2, 0.5), 0)
})

test('snaps to the nearest edit point within a tolerance', () => {
  const points = [0, 4, 8, 12]
  assert.equal(snapTime(4.2, points, 0.5), 4)
  assert.equal(snapTime(5.1, points, 0.5), 5.1)
  assert.equal(snapTime(11.9, points, 0.5), 12)
  assert.equal(snapTime(4.2, [Number.NaN, 4], 0.5), 4)
})

test('pans by the visible time span and stops at the ends', () => {
  assert.equal(panTimeline(120, 4, 45, 0.5), 60)
  assert.equal(panTimeline(120, 4, 45, -0.5), 30)
  assert.equal(panTimeline(120, 4, 45, -10), 0)
  assert.equal(panTimeline(120, 4, 45, 10), 90)
})

const speech = (count, length = 1) => Array.from({ length: count }, (_, index) => ({ start: index * length, end: (index + 1) * length, text: String(index) }))

test('draws only the words in view, including one that began just before it', () => {
  const cues = speech(1000)
  const shown = visibleWords(cues, 100.5, 104)
  assert.deepEqual(shown.map(cue => cue.start), [100, 101, 102, 103])
  assert.deepEqual(visibleWords(cues, 5000, 6000), [])
  assert.deepEqual(visibleWords([], 0, 10), [])
  // Touching the edge is not in view.
  assert.deepEqual(visibleWords(cues, 10, 12).map(cue => cue.start), [10, 11])
})

test('thins a very long transcript to evenly spread words instead of thousands of buttons', () => {
  const cues = speech(20_000)
  const shown = visibleWords(cues, 0, 20_000, 240)
  assert.ok(shown.length <= 241, String(shown.length))
  assert.ok(shown.length >= 200, String(shown.length))
  assert.ok(shown.every((cue, index) => index === 0 || cue.start > shown[index - 1].start))
  const gaps = shown.slice(1).map((cue, index) => cue.start - shown[index].start)
  assert.ok(Math.max(...gaps) <= 2 * (20_000 / 240), 'no big hole in the lane')
  // Zoomed in far enough, every word comes back.
  assert.equal(visibleWords(cues, 1000, 1100, 240).length, 100)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { captionFileName, exportedCues, placeCues } from '../src/clip-subtitles.ts'
import { parseSubtitles, toSrt, toVtt } from '../src/subtitles.ts'

const style = { preset: 'classic', position: 'bottom', size: 'medium' }
const cue = (start, end, text) => ({ start, end, text })

test('a clip captions are written as seconds from the start of its file', () => {
  const clip = { id: 1, start: 20, end: 30, captions: { style, cues: [cue(10, 12, 'before'), cue(21, 23, 'one'), cue(28, 35, 'two')] } }
  assert.deepEqual(exportedCues(clip, [{ start: 0, end: 100 }], 100, false).map(c => [c.start, c.end, c.text]), [[1, 3, 'one'], [8, 10, 'two']])
})

test('cuts inside a clip close up in the file exactly as they do in the export', () => {
  const clip = { id: 1, start: 20, end: 40, segments: [{ start: 20, end: 25 }, { start: 30, end: 40 }], captions: { style, cues: [cue(21, 22, 'a'), cue(26, 29, 'gone'), cue(31, 33, 'b')] } }
  assert.deepEqual(exportedCues(clip, [{ start: 0, end: 100 }], 100, false).map(c => [c.start, c.end, c.text]), [[1, 2, 'a'], [6, 8, 'b']])
})

test('a clip with no captions, or only blank ones, writes none', () => {
  assert.deepEqual(exportedCues({ id: 1, start: 0, end: 10 }, [{ start: 0, end: 100 }], 100, false), [])
  assert.deepEqual(exportedCues({ id: 1, start: 0, end: 10, captions: { style, cues: [cue(1, 2, '  ')] } }, [{ start: 0, end: 100 }], 100, false), [])
})

test('captions imported against the clip start land inside the clip in video time', () => {
  const placed = placeCues([cue(0, 2, 'a'), cue(8, 14, 'b'), cue(11, 12, 'late')], { start: 50, end: 60 }, 'clip')
  assert.deepEqual(placed.cues.map(c => [c.start, c.end, c.text]), [[50, 52, 'a'], [58, 60, 'b']])
  assert.equal(placed.dropped, 1)
})

test('imported clip time skips footage the clip has cut out', () => {
  const target = { start: 20, end: 40, segments: [{ start: 20, end: 25 }, { start: 30, end: 40 }] }
  const placed = placeCues([cue(1, 2, 'a'), cue(6, 8, 'b'), cue(4, 9, 'spans')], target, 'clip')
  assert.deepEqual(placed.cues.map(c => [c.start, c.end, c.text]), [[21, 22, 'a'], [24, 25, 'spans'], [31, 33, 'b']])
})

test('captions imported in video time are cut to the clip and the rest dropped', () => {
  const placed = placeCues([cue(5, 9, 'out'), cue(48, 52, 'edge'), cue(55, 56, 'in'), cue(59, 70, 'tail')], { start: 50, end: 60 }, 'video')
  assert.deepEqual(placed.cues.map(c => [c.start, c.end, c.text]), [[50, 52, 'edge'], [55, 56, 'in'], [59, 60, 'tail']])
  assert.equal(placed.dropped, 1)
})

test('a file saved by Clips reads back to the same captions in every format', () => {
  const cues = [cue(1, 2.5, 'Hello'), cue(3, 4.25, 'World & more')]
  for (const [name, text] of [['a.srt', toSrt(cues)], ['a.vtt', toVtt(cues)]]) {
    assert.deepEqual(parseSubtitles(name, text).map(c => [c.start, c.end, c.text]), [[1, 2.5, 'Hello'], [3, 4.25, 'World & more']], name)
  }
  assert.match(toVtt(cues), /^WEBVTT\n\n00:00:01\.000 --> 00:00:02\.500\nHello\n/)
})

test('file names from clip titles are safe on every system', () => {
  assert.equal(captionFileName('Q&A: "why?" / how', 'srt'), 'Q&A why how.srt')
  assert.equal(captionFileName('  ', 'vtt'), 'captions.vtt')
  assert.equal(captionFileName('x'.repeat(200), 'ass').length, 84)
})

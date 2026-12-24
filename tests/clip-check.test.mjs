// Mistakes found by reading Clips and publishing again.
import test from 'node:test'
import assert from 'node:assert/strict'

globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const { pieceOfClip } = await import('../src/clip.ts')
const { clipDocument, emptyDocument } = await import('../src/clips/document-store.ts')
const { momentCache } = await import('../src/clips/speech-store.ts')
const { sourceRequest } = await import('../src/clips/session-store.ts')
const { recordEdit, redoEdit, undoEdit } = await import('../src/clips/edit-actions.ts')
const { mergeHeard } = await import('../src/clips/derived.ts')
const { beginBatch, cleanDescription, overdueUnits, postponeUnits, publishReducer, restorableBatch, serializeBatch, unsentCount } = await import('../src/publish.ts')
const cue = (start, end, text = 'x') => ({ start, end, text })

test('a piece of a split clip keeps its speed, color and removed pauses', () => {
  const clip = { id: 1, start: 0, end: 10, rate: 2, color: { look: 'warm' }, segments: [{ start: 0, end: 3 }, { start: 5, end: 10 }] }
  const first = pieceOfClip(clip, { start: 0, end: 6 }, 60)
  assert.deepEqual(first.segments, [{ start: 0, end: 3 }, { start: 5, end: 6 }])
  assert.equal(first.rate, 2)
  assert.deepEqual(first.color, clip.color)
  assert.equal(pieceOfClip(clip, { start: 3.5, end: 4.5 }, 60), null, 'nothing is left of a removed stretch')
  assert.deepEqual(pieceOfClip(clip, { start: 6, end: 12 }, 60).segments, [{ start: 6, end: 12 }], 'footage pulled in past the end comes along')
})

test('undo gives back the words that were heard, and keeps what was heard since', () => {
  clipDocument.setState({ ...emptyDocument(), past: [], future: [] }, true)
  const batch = (start, text) => ({ range: { start, end: start + 5 }, cues: [cue(start, start + 1, text)] })
  const said = () => momentCache.current.batches.map(item => item.cues[0].text)
  momentCache.current = { revision: sourceRequest.current, batches: [batch(0, 'helo')], matches: new Map() }
  recordEdit(false, true)
  momentCache.current = { ...momentCache.current, batches: [batch(0, 'hello')] }
  momentCache.current.batches.push(batch(5, 'later'))
  undoEdit()
  assert.deepEqual(said(), ['helo', 'later'])
  redoEdit()
  assert.deepEqual(said(), ['hello', 'later'])
  assert.equal('heard' in clipDocument.getState(), false)
})

test('edited captions take the place of the same words heard at slightly different times', () => {
  assert.deepEqual(mergeHeard([cue(0, 2, 'a'), cue(2, 4, 'b')], [cue(0.1, 2.1, 'A')]).map(item => item.text), ['A', 'b'])
  assert.deepEqual(mergeHeard([cue(0, 4, 'long line')], [cue(3.5, 4, 'line')]).map(item => item.text), ['long line'], 'words only partly covered are not lost, nor said twice')
  assert.deepEqual(mergeHeard([cue(0, 4, 'long line')], [cue(3.5, 4, 'corrected')]).map(item => item.text), ['long line', 'corrected'])
  assert.deepEqual(mergeHeard([], [cue(0, 2, 'one'), cue(0.2, 2.2, 'two')]).map(item => item.text), ['one'])
})

const HOUR = 3_600_000
const now = Date.parse('2030-01-10T12:00:00Z')
const at = hours => new Date(now + hours * HOUR).toISOString()
const plan = times => ({
  targets: [{ destination: 'youtube', channelId: 'UC1' }], privacy: 'private', madeForKids: false, staged: false, project: 'p-1',
  owners: times.map((_, index) => index), clipIds: times.map((_, index) => index + 1), clipTitles: times.map(() => 'T'), clipDescriptions: times.map(() => ''), clipPublishAt: times,
})
const saved = times => times.reduce((batch, _, index) => publishReducer(batch, { type: 'saved', index, path: `${index}.mp4` }), beginBatch(plan(times)))

test('a schedule that has gone by moves later as a whole, and one still ahead stays', () => {
  const batch = saved([at(-49), at(-25), at(5)])
  assert.deepEqual(overdueUnits(batch, [0, 1, 2], now), [0, 1])
  const times = postponeUnits(batch, [0, 1, 2], now).units.map(unit => Date.parse(unit.publishAt))
  assert.ok(times.every(time => time > now))
  assert.ok(Math.abs(times[1] - times[0] - 24 * HOUR) <= HOUR && Math.abs(times[2] - times[1] - 30 * HOUR) <= HOUR, 'they stay as far apart, give or take a clock change')
  assert.ok(times[0] - now <= 25 * HOUR)
  const ahead = saved([at(5)])
  assert.equal(postponeUnits(ahead, [0], now), ahead)
})

test('uploads held back or failed count as unsent, and a queue remembers its project', () => {
  let batch = saved([null, null, null])
  batch = publishReducer(batch, { type: 'start', index: 0 })
  batch = publishReducer(batch, { type: 'finished', index: 0, videoId: 'v', url: 'u' })
  assert.equal(unsentCount(batch), 2)
  assert.equal(restorableBatch(serializeBatch(batch)).project, 'p-1')
})

test('a description is cut where YouTube would refuse it, never inside a letter', () => {
  const text = cleanDescription('ẹ'.repeat(3000))
  assert.equal(new TextEncoder().encode(text).length, 4998)
  assert.equal(cleanDescription('a'.repeat(5000)).length, 5000)
  assert.equal(cleanDescription('<b>'), 'b')
})

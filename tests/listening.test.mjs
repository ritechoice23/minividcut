import assert from 'node:assert/strict'
import test from 'node:test'
import { quietRuns, songsIn, STEP } from '../src/listening.ts'
import { findCuts, findQuietCuts, tightenCuts } from '../src/tighten.ts'
import { addMedia, newEdit, placeMedia, rippleDelete } from '../src/edit-doc.ts'
import { applyChanges, sparingSongs, tightenChanges } from '../src/edit-ai.ts'
import { soundNote } from '../src/edit-ask.ts'
import { createWorker } from '../src/agent-tools/worker.ts'

const word = (start, end, text = 'word') => ({ start, end, text })
const cue = words => ({ start: words[0].start, end: words.at(-1).end, text: words.map(({ text }) => text).join(' '), words })
/** Speech at a natural pace, about two and a half words a second. */
const talk = (from, to) => { const words = []; for (let at = from; at + 0.3 <= to; at += 0.4) words.push(word(+at.toFixed(2), +(at + 0.3).toFixed(2))); return words }
/** Loudness with `loud` stretches of [from, to, level]. */
const sound = (seconds, loud) => {
  const steps = new Uint8Array(Math.round(seconds / STEP)).fill(1)
  for (const [from, to, level = 200] of loud) for (let at = Math.round(from / STEP); at < Math.round(to / STEP); at++) steps[at] = level
  return steps
}
/** Three bytes a second; `parts` are [from, to, pitch, held, tones]. */
const notes = (seconds, parts) => {
  const out = new Uint8Array(seconds * 3)
  for (const [from, to, ...three] of parts) for (let at = from; at < to; at++) out.set(three, at * 3)
  return out
}
const SPEECH = [180, 10, 5]
const SUNG = [200, 120, 60]
const BAND = [60, 10, 200]

test('songs are found by held notes or by a band, and speech over music is not one', () => {
  const words = [...talk(0, 60), word(65, 66), word(70, 71), word(80, 81), ...talk(120, 180)]
  const song = songsIn(notes(180, [[0, 60, ...SPEECH], [60, 120, ...SUNG], [120, 180, ...SPEECH]]), words)
  assert.equal(song.length, 1)
  assert.ok(Math.abs(song[0].start - 60) <= 5 && Math.abs(song[0].end - 120) <= 5, JSON.stringify(song))
  assert.equal(songsIn(notes(60, [[0, 60, ...BAND]]), []).length, 1)
  assert.deepEqual(songsIn(notes(60, [[0, 60, ...BAND]]), talk(0, 60)), [])
  assert.deepEqual(songsIn(notes(60, [[0, 60, ...SPEECH]]), talk(0, 60)), [])
  // One held vowel in a talk, and a short break between two verses.
  assert.deepEqual(songsIn(notes(60, [[0, 60, ...SPEECH], [30, 32, ...SUNG]]), talk(0, 60)), [])
  assert.equal(songsIn(notes(90, [[0, 40, ...SUNG], [50, 90, ...SUNG]]), []).length, 1)
  assert.deepEqual(songsIn(new Uint8Array(0), []), [])
})

test('a line without word times counts all of its words', () => {
  const lines = Array.from({ length: 15 }, (_, at) => word(at * 4, at * 4 + 3.5, 'this whole line was heard without the time of any word'))
  assert.deepEqual(songsIn(notes(60, [[0, 60, ...BAND]]), lines), [])
})

test('tightening keeps singing the speech engine did not hear, and cuts real silence', () => {
  const cues = [cue(talk(0, 10)), cue(talk(40, 50)), cue(talk(54, 60))]
  const steps = sound(60, [[0, 10], [12, 38], [40, 50], [54, 60]])
  assert.ok(findCuts(cues, { start: 0, end: 60 }).some(cut => cut.end - cut.start > 25), 'by words alone the song would go')
  const cuts = findQuietCuts(cues, { start: 0, end: 60 }, { steps, from: 0, songs: [{ start: 12, end: 38 }] })
  assert.ok(cuts.every(cut => cut.end <= 12.01 || cut.start >= 37.99), JSON.stringify(cuts))
  assert.ok(cuts.some(cut => cut.start > 50 && cut.end < 54))
  // Even when no song was recognised, sound without words is never cut.
  assert.ok(findQuietCuts(cues, { start: 0, end: 60 }, { steps, from: 0, songs: [] }).every(cut => quietRuns({ steps, from: 0 }, cut).some(run => run.start <= cut.start + 0.03 && run.end >= cut.end - 0.03)))
})

test('fillers and breaks inside a song stay, and silence around laughter keeps its room', () => {
  const words = [word(1, 1.3), word(2, 2.4, 'mmm'), word(5, 5.4), word(20, 20.4), word(21, 21.3, 'um'), word(28, 28.4)]
  const steps = sound(30, [[1, 1.3], [2, 2.4], [5, 5.4], [20, 20.4], [21, 21.3], [24, 25.5], [28, 28.4]])
  const cuts = findQuietCuts([cue(words)], { start: 0, end: 30 }, { steps, from: 0, songs: [{ start: 0, end: 10 }] })
  assert.ok(cuts.every(cut => cut.start >= 10), JSON.stringify(cuts))
  assert.ok(cuts.some(cut => cut.start <= 21 && cut.end >= 21.3), 'the um in speech goes')
  assert.ok(!cuts.some(cut => cut.start < 25.5 && cut.end > 24), 'the laugh stays')
  const nearest = cuts.filter(cut => cut.start >= 25.5)[0]
  assert.ok(!nearest || nearest.start >= 25.5 + 0.7)
})

test('long silence keeps more than a short pause, and nothing is guessed when the sound is unknown', () => {
  const cues = [cue(talk(0, 10)), cue(talk(11, 20)), cue(talk(26, 40))]
  const steps = sound(40, [[0, 10], [11, 20], [26, 40]])
  const left = cuts => 6 - cuts.filter(cut => cut.start > 19 && cut.end < 27).reduce((sum, cut) => sum + cut.end - cut.start, 0)
  assert.ok(left(findQuietCuts(cues, { start: 0, end: 40 }, { steps, from: 0, songs: [] })) > 0.9)
  const blind = tightenCuts(cues, { start: 0, end: 40 }, undefined)
  assert.ok(blind.length && blind.every(cut => cut.end - cut.start < 2.5))
})

test('one-click tightening in an edit works around songs', () => {
  const cues = [cue(talk(0, 10)), cue(talk(40, 50))]
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 50, width: 1920, height: 1080, transcript: cues })
  const doc = placeMedia(added.doc, 'm1', { track: 't1', start: 0 }).doc
  const steps = sound(50, [[0, 10], [10, 39], [40, 50]])
  const changes = tightenChanges(doc, new Map([['m1', { steps, from: 0, songs: [{ start: 10, end: 39 }] }]]))
  const length = edit => edit.items.reduce((sum, item) => sum + item.length, 0)
  assert.ok(length(applyChanges(doc, changes)) > 48)
  assert.match(soundNote(doc, {}, new Map([['m1', [{ start: 10, end: 39 }]]])), /singing or music at 10\.0-39\.0/)
  const cut = (start, end) => ({ range: { start, end }, reason: 'said twice' })
  assert.deepEqual(sparingSongs({ cuts: [cut(2, 4), cut(12, 15)], hook: null }, [{ start: 10, end: 39 }]).cuts, [cut(2, 4)])
})

/** Twenty seconds of talk, a song of thirty, silence, and talk again. */
function service() {
  const lyrics = [word(24, 25, 'holy'), word(26, 27, 'holy'), word(28, 29, 'lord'), word(33, 34, 'holy'), word(35, 36, 'holy'), word(37, 38, 'lord'), word(41, 42, 'mmm')]
  const cues = [cue(talk(0, 20)), cue(lyrics.slice(0, 3)), cue(lyrics.slice(3, 6)), cue(lyrics.slice(6)), cue(talk(58, 68)), cue(talk(72, 80))]
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 80, width: 1920, height: 1080, transcript: cues })
  const doc = placeMedia(added.doc, 'm1', { track: 't1', start: 0 }).doc
  const steps = sound(80, [[0, 20], [22, 29.5], [32, 50], [58, 68], [72, 80]])
  const held = notes(80, [[0, 20, ...SPEECH], [20, 52, ...SUNG], [58, 80, ...SPEECH]])
  const shown = []
  const worker = createWorker({ base: () => doc, time: 0, selection: [], pins: [], helpers: { sound: async () => steps, notes: async () => held, show: draft => { shown.push(draft); return true }, stopped: () => false, remember() {} } })
  const length = () => shown.at(-1).items.reduce((sum, item) => sum + item.length, 0)
  return { worker, shown, length }
}

test('the assistant is told where the songs are and what fills each gap', async () => {
  const { worker } = service()
  const words = (await worker.run('read-words', {})).text
  assert.match(words, /♪/)
  assert.match(words, /without words: singing or music/)
  assert.match(words, /without words: silence/)
  assert.match((await worker.run('read-sound', {})).text, /Singing or music, to be kept whole/)
  assert.doesNotMatch((await worker.run('find-retakes', {})).text, /holy/)
})

test('its cutting leaves songs whole unless it was asked not to', async () => {
  const kept = service()
  const done = await kept.worker.run('cut-quiet', { reason: 'x' })
  assert.ok(!done.error, done.text)
  assert.match(done.text, /Singing and music were left whole/)
  const inside = kept.shown.at(-1).items.some(item => item.sourceStart <= 24 && item.sourceStart + item.length >= 48)
  assert.ok(inside, 'the song is still one piece')
  const fillers = await service().worker.run('cut-fillers', { reason: 'x' })
  assert.ok(fillers.error)
  const all = service()
  const asked = await all.worker.run('cut-quiet', { songs: true, reason: 'x' })
  assert.ok(!asked.error, asked.text)
  assert.ok(all.length() < kept.length())
  assert.ok(!(await service().worker.run('cut-fillers', { songs: true, reason: 'x' })).error)
})

test('a pause it names stays, and a cut through a song is pointed out', async () => {
  const { worker, shown } = service()
  await worker.run('cut-quiet', { leave: [70], reason: 'x' })
  assert.ok(shown.at(-1).items.some(item => item.sourceStart <= 67 && item.sourceStart + item.length >= 73))
  const other = service()
  assert.match((await other.worker.run('delete-range', { start: 30, end: 36, reason: 'x' })).text, /cut into singing or music/)
  const whole = service()
  assert.doesNotMatch((await whole.worker.run('delete-range', { start: 20.2, end: 56, reason: 'x' })).text, /cut into singing/)
})

test('many cuts at uneven times never leave pieces over each other', () => {
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 80, width: 1920, height: 1080, transcript: [] })
  let doc = placeMedia(added.doc, 'm1', { track: 't1', start: 0 }).doc
  for (let at = 60; at > 2; at -= 3.70037) doc = rippleDelete(doc, { start: at, end: at + 1.23456 })
  const pieces = [...doc.items].sort((a, b) => a.start - b.start)
  assert.ok(pieces.length > 10)
  for (let at = 1; at < pieces.length; at++) assert.ok(pieces[at - 1].start + pieces[at - 1].length <= pieces[at].start + 1e-6)
})

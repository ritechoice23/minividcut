import assert from 'node:assert/strict'
import test from 'node:test'
import { runAction } from '../src/edit-actions.ts'
import { balanceMusic, balanceOf, voicesAndMusic, writeBalance } from '../src/edit-balance.ts'
import { addMedia, addTrack, editDuration, findItem, newEdit, parseEdit, placeMedia, rippleDelete, serializeEdit, splitAt } from '../src/edit-doc.ts'
import { levelAt, parseLevels, setLevel, shapeLevels } from '../src/edit-levels.ts'
import { resizeItem, trimAt } from '../src/edit-precision.ts'
import { compileMix, mixLevel, setProps } from '../src/edit-render.ts'
import { createWorker } from '../src/agent-tools/worker.ts'

const dB = level => 20 * Math.log10(level)
/** A minute of talk on track 1 and a ten second song on track 2. The song may come from a video file. */
function song(kind = 'audio') {
  const words = [{ text: 'Hello', start: 5, end: 9 }, { text: 'again', start: 20, end: 24 }]
  let made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/talk.mp4', name: 'talk.mp4', duration: 60, width: 1920, height: 1080, transcript: words.map(word => ({ start: word.start, end: word.end, text: word.text, words: [word] })) })
  made = placeMedia(made.doc, made.id, { track: 't1', start: 0 })
  const tune = addMedia(made.doc, { kind, path: 'C:/song.mp3', name: 'song.mp3', duration: 10, width: 0, height: 0 })
  const layer = addTrack(tune.doc)
  const doc = { ...layer.doc, items: [...layer.doc.items, { id: 'i9', kind: 'audio', media: tune.id, track: layer.id, start: 2, length: 10, sourceStart: 0 }] }
  return { doc, id: 'i9' }
}
const run = (doc, id, args) => runAction(id, { doc, time: 0, selection: [] }, args).doc
const reread = doc => parseEdit(serializeEdit(doc))

test('a sound repeats to the end of the edit as one item, whatever file it comes from', () => {
  for (const kind of ['audio', 'video']) {
    const { doc, id } = song(kind)
    const next = run(doc, 'repeat-sound', { item: id })
    assert.deepEqual([findItem(next, id).start, findItem(next, id).length, findItem(next, id).loop], [2, 58, true])
    assert.equal(editDuration(next), 60)
    assert.equal(compileMix(next).find(sound => sound.id === id).repeats, 5)
    assert.deepEqual(findItem(reread(next), id), findItem(next, id), 'it is still there when the edit is opened again')
    const once = run(next, 'repeat-sound', { item: id, on: false })
    assert.deepEqual([findItem(once, id).length, findItem(once, id).loop], [10, undefined])
    assert.equal(findItem(run(doc, 'repeat-sound', { item: id, to: 30 }), id).length, 28)
  }
})

test('a repeated sound stops at the next one, and says why it cannot repeat', () => {
  const { doc, id } = song()
  const copy = { ...findItem(doc, id), id: 'i10', start: 40 }
  const two = { ...doc, items: [...doc.items, copy] }
  assert.equal(findItem(run(two, 'repeat-sound', { item: id }), id).length, 38)
  const next = { ...doc, items: [...doc.items, { ...copy, start: 12 }] }
  assert.throws(() => run(next, 'repeat-sound', { item: id }), /i10.*follows right after/)
  assert.throws(() => run(doc, 'repeat-sound', { item: 'i1' }), /Separate the sound/)
})

test('sound can be turned up twelve decibels and no further', () => {
  const { doc, id } = song()
  const louder = run(doc, 'set-volume', { item: id, db: 6 })
  assert.ok(Math.abs(dB(mixLevel(compileMix(louder).find(sound => sound.id === id), 6)) - 6) < 1e-6)
  assert.equal(findItem(reread(louder), id).props.gain, 6)
  assert.throws(() => run(doc, 'set-volume', { item: id, db: 13 }))
})

test('volume changes smoothly around a stretch and keeps its level elsewhere', () => {
  const points = shapeLevels(undefined, 20, { from: 5, to: 10, db: -12, ramp: 2 })
  assert.deepEqual([0, 3, 4, 5, 10, 11, 12, 20].map(at => levelAt(points, at)), [0, 0, -6, -12, -12, -6, 0, 0])
  // From a moment to the end, and a second change on top of the first.
  const rise = shapeLevels(points, 20, { from: 15, to: 20, db: 6, ramp: 1 })
  assert.deepEqual([8, 13, 15, 20].map(at => levelAt(rise, at)), [-12, 0, 6, 6])
  assert.equal(levelAt(shapeLevels(undefined, 20, { from: 0, to: 4, db: -20 }), 1), -20)
  assert.deepEqual(setLevel([{ at: 1, db: 0 }], 1.01, 4), [{ at: 1.01, db: 4 }])
  for (const bad of [[{ at: -1, db: 0 }], [{ at: 1, db: 13 }], [{ at: 1 }], 'x', Array(201).fill({ at: 1, db: 0 })]) assert.equal(parseLevels(bad), undefined)
})

test('cutting, trimming and changing speed keep the volume where it was', () => {
  const { doc: plain, id } = song()
  const doc = run(plain, 'shape-volume', { item: id, from: 6, to: 8, db: -12, ramp: 1 })
  const heard = (edit, at) => compileMix(edit).filter(sound => sound.path.endsWith('song.mp3')).reduce((sum, sound) => sum + mixLevel(sound, at), 0)
  const moments = [3, 5.5, 6.5, 7.5, 8.5, 11]
  assert.ok(Math.abs(dB(heard(doc, 7)) + 12) < 0.01)
  const same = (edit, by = 0, from = 0) => { for (const at of moments) if (at >= from) assert.ok(Math.abs(heard(edit, at - by) - heard(doc, at)) < 0.01, `${at}: ${heard(edit, at - by)} and ${heard(doc, at)}`) }
  same(splitAt(doc, id, 6.8))
  same(reread(doc))
  same(trimAt(doc, id, 5.2, 'in'), 0, 5.5)
  same(resizeItem(trimAt(doc, id, 5.2, 'in'), id, 'in', 2), 0, 5.5)
  same(rippleDelete(doc, { start: 2.5, end: 5.4 }), 2.9, 5.5)
  const fast = setProps(doc, id, { rate: 2 })
  assert.ok(Math.abs(heard(fast, 2 + (7 - 2) / 2) - heard(doc, 7)) < 0.01)
  assert.equal(findItem(run(doc, 'shape-volume', { item: id, clear: true }), id).props.levels, undefined)
  assert.throws(() => run(doc, 'shape-volume', { item: id, from: 30, to: 40, db: 0 }), /plays from 2s to 12s/)
})

/** The song at one level and the voice at another, in dB, for a whole minute. */
const report = (voice, music, peak = -3) => ({ step: 0.1, voice: Array(600).fill(voice), music: Array(600).fill(-100).map((none, at) => at >= 20 && at < 120 ? music : none), peak })

test('music too close to a voice is found, and brought down only there', async () => {
  const { doc, id } = song()
  const groups = voicesAndMusic(doc)
  assert.deepEqual([groups.voice.map(sound => sound.id), groups.music.map(sound => sound.id), groups.length], [['i1'], [id], 60])
  const loud = balanceOf(doc, report(-20, -24, 2))
  assert.deepEqual([loud.parts.length, loud.close.length, Math.round(loud.close[0].gap)], [1, 1, 4], 'the second word has no music under it')
  assert.match(writeBalance(loud), /too close to the voice in 1 of 1/)
  assert.match(writeBalance(loud), /2\.0 dB over full level/)
  assert.deepEqual(findItem(balanceMusic(doc, loud), id).props, { duck: true, duckLevel: -11 })
  assert.equal(findItem(balanceMusic(run(doc, 'set-ducking', { item: id, db: -6 }), loud), id).props.duckLevel, -17)
  assert.equal(balanceOf(doc, report(-20, -34)).close.length, 0)
  assert.match(writeBalance(balanceOf(doc, report(-20, -100))), /Nothing plays under speech/)

  const shown = []
  const worker = createWorker({ base: () => doc, time: 0, selection: [], pins: [], helpers: { sound: async () => undefined, show: draft => !!shown.push(draft), stopped: () => false, remember() {}, balance: async edit => balanceOf(edit, report(-20, findItem(edit, id).props?.duck ? -36 : -24)) } })
  assert.match((await worker.run('measure-mix', {})).text, /too close/)
  assert.match((await worker.run('balance-music', { reason: 'The song covers the voice' })).text, /Done: Lower music under speech/)
  assert.match((await worker.run('balance-music', { reason: 'Again' })).text, /Not done. The music already leaves room/)
})

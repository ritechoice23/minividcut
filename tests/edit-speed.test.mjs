import assert from 'node:assert/strict'
import test from 'node:test'
import { runAction } from '../src/edit-actions.ts'
import { addMedia, addTrack, editDuration, findItem, newEdit, parseEdit, pieceSource, placeMedia, rippleDelete, serializeEdit, sourceToTimeline, splitAt, timelineToSource, trackWords } from '../src/edit-doc.ts'
import { resizeItem, trimAt } from '../src/edit-precision.ts'
import { compileMix, setProps } from '../src/edit-render.ts'
import { bendSpeed, elapsedAt, played, rateAt, sourceEnd } from '../src/edit-time.ts'

const near = (a, b, by = 0.002, why) => assert.ok(Math.abs(a - b) <= by, `${why ?? ''} ${a} and ${b}`)
const words = Array.from({ length: 50 }, (_, at) => ({ text: `w${at}`, start: at + 0.1, end: at + 0.8 }))
/** A minute of footage with a word every second, its first forty seconds on the timeline, a clip after it and a title over it. */
function talk() {
  const made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 60, width: 1920, height: 1080, transcript: [{ start: 0, end: 50, text: words.map(word => word.text).join(' '), words }] })
  let doc = placeMedia(made.doc, made.id, { track: 't1', start: 0 }).doc
  doc = trimAt(doc, 'i1', 40, 'out')
  const layer = addTrack(doc)
  return { ...layer.doc, items: [...layer.doc.items, { ...findItem(doc, 'i1'), id: 'i2', start: 40, length: 5, sourceStart: 45 }, { id: 'i3', kind: 'text', track: layer.id, start: 30, length: 3, text: 'Title' }] }
}
const run = (doc, id, args) => runAction(id, { doc, time: 0, selection: [] }, args).doc
const word = (doc, text) => trackWords(doc, 't1').find(entry => entry.text === text)
const reread = doc => parseEdit(serializeEdit(doc))

test('time in the file and time on the timeline are the exact reverse of each other', () => {
  const props = { speeds: [{ at: 1, rate: 0.5 }, { at: 3, rate: 4 }, { at: 3, rate: 1 }, { at: 8, rate: 1 }, { at: 9, rate: 2 }] }
  near(played(props, 3), 0.5 + 4.5)
  let sum = 0
  for (let at = 0; at < 12; at += 0.001) sum += rateAt(props, at + 0.0005) * 0.001
  near(played(props, 12), sum, 0.005)
  for (let at = -2; at < 14; at += 0.13) near(elapsedAt(props, played(props, at)), at, 1e-6)
  assert.equal(played({ rate: 1.5 }, 4), 6)
  assert.equal(elapsedAt(undefined, 4), 4)
})

test('a stretch plays at the new speed and nothing is lost before or after it', () => {
  const doc = talk()
  const fast = run(doc, 'ramp-speed', { item: 'i1', from: 10, to: 20, rate: 2 })
  const clip = findItem(fast, 'i1')
  near(sourceEnd(clip), 40)
  assert.ok(clip.length > 34 && clip.length < 35.1, String(clip.length))
  near(clip.start + clip.length, findItem(fast, 'i2').start)
  assert.ok(editDuration(fast) < 40.1)
  // Every word is on the footage it is spoken in, and the ones in the stretch take half as long.
  for (const { text, start } of trackWords(fast, 't1').filter(entry => entry.start < clip.length)) near(timelineToSource(clip, start), words[Number(text.slice(1))].start)
  near(word(fast, 'w15').end - word(fast, 'w15').start, 0.35)
  near(word(fast, 'w5').start, word(doc, 'w5').start, 0.0001)
  near(word(fast, 'w30').end - word(fast, 'w30').start, 0.7)
  // The title stays over the word it was put on.
  near(findItem(fast, 'i3').start - word(fast, 'w30').start, -0.1)
  near(sourceToTimeline(fast, 'm1', { start: 15.1, end: 15.8 })[0].start, word(fast, 'w15').start)
  assert.deepEqual(reread(fast), fast)
  // A second change leaves the first one alone.
  const both = run(fast, 'ramp-speed', { item: 'i1', from: word(fast, 'w30').start, to: word(fast, 'w33').end, rate: 0.5, ramp: 0 })
  near(word(both, 'w31').end - word(both, 'w31').start, 1.4)
  near(word(both, 'w15').start, word(fast, 'w15').start)
  near(sourceEnd(findItem(both, 'i1')), 40)
  const back = run(both, 'ramp-speed', { item: 'i1', clear: true })
  assert.equal(findItem(back, 'i1').props?.speeds, undefined)
  near(findItem(back, 'i1').length, 40)
  near(findItem(back, 'i3').start, 30)
})

test('cutting, trimming, stretching and one speed for all keep the words in place', () => {
  const doc = run(talk(), 'ramp-speed', { item: 'i1', from: 10, to: 20, rate: 3, ramp: 1 })
  const places = edit => Object.fromEntries(trackWords(edit, 't1').map(({ text, start }) => [text, start]))
  const whole = places(doc)
  const same = (edit, by = 0, from = 0, to = Infinity) => { for (const [text, at] of Object.entries(places(edit))) if (whole[text] >= from && whole[text] < to) near(at, whole[text] - by, 0.004, text) }
  const at = whole.w15 - 0.05
  same(splitAt(doc, 'i1', at))
  same(trimAt(doc, 'i1', at, 'in'))
  same(resizeItem(trimAt(doc, 'i1', at, 'in'), 'i1', 'in', at - 0.4), 0, at)
  same(resizeItem(trimAt(doc, 'i1', at, 'out'), 'i1', 'out', at + 6), 0, 0, at + 5)
  same(rippleDelete(doc, { start: 2, end: 4 }), 2, 4.2)
  const one = setProps(doc, 'i1', { rate: 2 })
  assert.equal(findItem(one, 'i1').props.speeds, undefined)
  near(findItem(one, 'i1').length, 20)
  // Backwards it shows the same footage, ending where it began.
  const back = findItem(setProps(doc, 'i1', { reverse: true }), 'i1')
  near(timelineToSource(back, back.start), 40)
  near(timelineToSource(back, back.start + back.length), 0)
  near(pieceSource(back, back.start, 5), timelineToSource(back, back.start + 5))
})

test('the volume over time and the sound of an export follow the changed speed', () => {
  const quiet = run(talk(), 'shape-volume', { item: 'i1', from: 30, to: 35, db: -20 })
  const doc = run(quiet, 'ramp-speed', { item: 'i1', from: 10, to: 20, rate: 2 })
  const sound = compileMix(doc).find(entry => entry.id === 'i1')
  assert.equal(sound.rate, 1)
  assert.deepEqual(sound.speeds.map(([, rate]) => rate), findItem(doc, 'i1').props.speeds.map(speed => speed.rate))
  near(sound.levels.find(([, db]) => db === -20)[0], word(doc, 'w30').start - 0.1, 0.01)
  assert.equal(compileMix(talk())[0].speeds, undefined, 'nothing is added when it is not used')
})

test('a change that cannot be made says why', () => {
  const doc = talk()
  assert.throws(() => run(doc, 'ramp-speed', { item: 'i1', from: 50, to: 60, rate: 2 }), /plays from 0s to 40s/)
  assert.throws(() => run(doc, 'ramp-speed', { item: 'i1', clear: true }), /does not change/)
  assert.throws(() => run(doc, 'ramp-speed', { item: 'i1', from: 1, to: 2, rate: 9 }))
  // The whole clip has no other part to change from.
  assert.deepEqual(bendSpeed(findItem(doc, 'i1'), { from: 0, to: 40, rate: 2 }).map(speed => speed.rate), [2, 2])
})

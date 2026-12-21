import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, parseEdit, serializeEdit, splitAt, timelineToSource, rippleDelete, trackWords, editDuration, isTimed } from '../src/edit-doc.ts'
import { freezeFrame } from '../src/edit-retime.ts'
import { setProps, compileMix } from '../src/edit-render.ts'
import { resizeItem, trimAt } from '../src/edit-precision.ts'
import { runAction, sceneList } from '../src/edit-actions.ts'

function fixture(duration = 10) {
  let d = newEdit({ id: 'rt', name: 'Retime', now: 1 })
  const m = addMedia(d, { kind: 'video', name: 'Reel', path: 'reel.mp4', width: 640, height: 480, duration })
  d = placeMedia(m.doc, m.id, { track: 't1', start: 0 }).doc
  return d
}
const ctx = (doc, time = 0, selection = []) => ({ doc, time, selection })
const clip = d => sceneList(d)[0]

test('speed now goes from a quarter to four times', () => {
  let d = runAction('set-speed', ctx(fixture()), { rate: 4 }).doc
  assert.equal(clip(d).props.rate, 4)
  assert.equal(clip(d).length, 2.5)
  d = runAction('set-speed', ctx(fixture()), { rate: 0.25 }).doc
  assert.equal(clip(d).length, 40)
  assert.throws(() => runAction('set-speed', ctx(fixture()), { rate: 5 }), /0.25x to 4x/)
  assert.deepEqual(parseEdit(serializeEdit(d)).items, d.items)
})

test('a reversed clip plays its source from the end and survives saving', () => {
  const d = runAction('reverse', ctx(fixture()), {}).doc
  const c = clip(d)
  assert.equal(timelineToSource(c, 0), 10)
  assert.equal(timelineToSource(c, 10), 0)
  assert.equal(timelineToSource(c, 2.5), 7.5)
  assert.throws(() => runAction('reverse', ctx(d), { on: true }), /already reversed/)
  assert.equal(clip(runAction('reverse', ctx(d), {}).doc).props.reverse, undefined)
  assert.deepEqual(parseEdit(serializeEdit(d)).items, d.items)
  assert.equal(compileMix(d)[0].reverse, true)
})

test('cutting a reversed clip keeps each half on the right part of the source', () => {
  const d = runAction('reverse', ctx(fixture()), {}).doc
  const cut = splitAt(d, clip(d).id, 4)
  const [first, second] = sceneList(cut)
  assert.deepEqual([first.length, second.length], [4, 6])
  // The first half shows source 10 down to 6; the second 6 down to 0.
  assert.equal(timelineToSource(first, 0), 10)
  assert.equal(timelineToSource(first, 4), 6)
  assert.equal(timelineToSource(second, 4), 6)
  assert.equal(timelineToSource(second, 10), 0)
  const inner = rippleDelete(d, { start: 2, end: 5 })
  const [a, b] = sceneList(inner)
  assert.equal(timelineToSource(a, 0), 10)
  assert.equal(timelineToSource(a, 2), 8)
  assert.equal(timelineToSource(b, 2), 5, 'the part after the cut resumes where it left off')
  assert.equal(timelineToSource(b, 7), 0)
  assert.deepEqual(parseEdit(serializeEdit(inner)).items, inner.items)
})

test('trimming and stretching a reversed clip move the right end of the source', () => {
  const d = runAction('reverse', ctx(fixture(20)), {}).doc
  const short = trimAt(d, clip(d).id, 5, 'in')
  assert.equal(timelineToSource(clip(short), 5), 15, 'the start still shows what it did')
  const shorter = trimAt(d, clip(d).id, 5, 'out')
  assert.equal(timelineToSource(clip(shorter), 0), 20)
  assert.equal(timelineToSource(clip(shorter), 5), 15)
  const room = fixture(20)
  const half = trimAt(room, clip(room).id, 10, 'in')
  const reversed = runAction('reverse', ctx(half), { item: clip(half).id }).doc
  const longer = resizeItem(reversed, clip(reversed).id, 'out', clip(reversed).start + 15)
  assert.equal(clip(longer).length, 15)
  assert.equal(timelineToSource(clip(longer), clip(longer).start + 15), 5, 'it grew into earlier footage')
  assert.equal(clip(resizeItem(reversed, clip(reversed).id, 'out', clip(reversed).start + 30)).length, 20, 'and stops where the footage starts')
})

test('freeze frame cuts the clip, holds one picture and moves what follows', () => {
  let d = fixture()
  const text = runAction('add-text', ctx(d, 8), { text: 'later', at: 8, length: 1 }).doc
  const out = freezeFrame(text, clip(text).id, 4, 3)
  const [a, hold, b] = sceneList(out.doc)
  assert.deepEqual([a.length, hold.start, hold.length, b.start, b.length], [4, 4, 3, 7, 6])
  assert.equal(hold.props.freeze, true)
  assert.equal(hold.props.muted, true)
  assert.equal(timelineToSource(hold, 5), 4)
  assert.equal(timelineToSource(b, 7), 4, 'the footage resumes where it paused')
  assert.equal(out.doc.items.find(i => i.kind === 'text').start, 11, 'titles after it move too')
  assert.equal(editDuration(out.doc), 13)
  assert.deepEqual(parseEdit(serializeEdit(out.doc)).items, out.doc.items)
  assert.equal(compileMix(out.doc).length, 2, 'the held frame is silent')
  assert.equal(trackWords(out.doc, 't1').length, 0)
  assert.equal(freezeFrame(d, clip(d).id, 30), null)
})

test('freeze frame works at the very start and end, and by action', () => {
  const d = fixture()
  const atStart = freezeFrame(d, clip(d).id, 0, 1).doc
  assert.deepEqual(sceneList(atStart).map(i => [i.start, i.length, !!i.props?.freeze]), [[0, 1, true], [1, 10, false]])
  const atEnd = runAction('freeze-frame', ctx(d, 10), { item: clip(d).id, length: 2 }).doc
  assert.deepEqual(sceneList(atEnd).map(i => [i.start, i.length, !!i.props?.freeze]), [[0, 10, false], [10, 2, true]])
  assert.equal(timelineToSource(sceneList(atEnd)[1], 11), 9.999, 'the last frame of the footage')
  const held = sceneList(runAction('freeze-frame', ctx(d, 5), {}).doc)[1]
  const again = runAction('freeze-frame', ctx(d, 5), {}).doc
  assert.throws(() => runAction('freeze-frame', ctx(again, held.start + 1), { item: held.id }), /already a held frame/)
})

test('a held frame can be lengthened and cut like any item', () => {
  const base = fixture()
  const d = freezeFrame(base, clip(base).id, 10, 1).doc
  const hold = sceneList(d)[1]
  const longer = resizeItem(d, hold.id, 'out', hold.start + 5)
  assert.equal(sceneList(longer)[1].length, 5, 'no footage limit on a held frame')
  const halves = splitAt(longer, hold.id, hold.start + 2)
  assert.deepEqual(sceneList(halves).slice(1, 3).map(i => [i.length, i.props.freeze, timelineToSource(i, i.start)]), [[2, true, 9.999], [3, true, 9.999]])
  assert.ok(isTimed(hold))
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { runAction } from '../src/edit-actions.ts'
import { addMedia, findItem, mediaById, newEdit, parseEdit, placeMedia, serializeEdit, trackWords } from '../src/edit-doc.ts'
import { besideLine, dropLine, placeLine, saidIt, takeSpan } from '../src/edit-lines.ts'

const words = Array.from({ length: 20 }, (_, at) => ({ text: `w${at}`, start: at, end: at + 0.8 }))
function talk() {
  const transcript = [words.slice(0, 10), words.slice(10)].map(part => ({ start: part[0].start, end: part.at(-1).end, text: part.map(word => word.text).join(' '), words: part }))
  const made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 20, width: 1920, height: 1080, transcript })
  return placeMedia(made.doc, made.id, { track: 't1', start: 0 }).doc
}
const file = { kind: 'audio', path: 'C:/Voice-1.wav', name: 'Voice-1.wav', duration: 5, width: 0, height: 0 }
const ask = (doc, args) => runAction('ask-for-voice', { doc, time: 0, selection: [] }, args).doc

test('a line waits with the edit until it is recorded or skipped', () => {
  const doc = ask(ask(talk(), { text: '  Later  line ', at: 9 }), { text: 'Hello there', at: 4, until: 6 })
  assert.deepEqual(doc.lines, [{ id: 'v2', text: 'Hello there', at: 4, until: 6 }, { id: 'v1', text: 'Later line', at: 9 }])
  assert.deepEqual(parseEdit(serializeEdit(doc)), doc)
  assert.deepEqual(doc.items, talk().items, 'nothing changes before it is recorded')
  assert.equal(dropLine(dropLine(doc, 'v1'), 'v2').lines, undefined)
  assert.throws(() => ask(talk(), { text: 'x', at: 5, until: 5.1 }), /0.2/)
  assert.throws(() => ask(talk(), { text: '   ', at: 5 }), /text|words/)
})

test('a take replaces only the words it was asked for, and the captions follow', () => {
  const { doc, id, over } = placeLine(ask(talk(), { text: 'new words here', at: 4, until: 6 }), 'v1', file, { from: 0.5, length: 2.6, gain: -3.2 })
  const clips = doc.items.filter(item => item.kind === 'clip').sort((a, b) => a.start - b.start)
  assert.deepEqual(clips.map(clip => [clip.start, clip.start + clip.length, !!clip.props?.muted]), [[0, 4, false], [4, 6, true], [6, 20, false]])
  const take = findItem(doc, id)
  assert.deepEqual([take.kind, take.start, take.length, take.sourceStart, take.props.gain], ['audio', 4, 2.6, 0.5, -3])
  assert.ok(Math.abs(over - 0.6) < 1e-9)
  assert.equal(doc.lines, undefined)
  assert.deepEqual(trackWords(doc, 't1').map(word => word.text), ['w0', 'w1', 'w2', 'w3', 'new', 'words', 'here', ...words.slice(6).map(word => word.text)])
  assert.ok(parseEdit(serializeEdit(doc)))
  assert.throws(() => placeLine(doc, 'v1', file, { from: 0, length: 1 }), /already recorded/)
})

test('captions stay when the old words are still heard elsewhere', () => {
  let doc = talk()
  const again = placeMedia({ ...doc, tracks: [...doc.tracks, { id: 't2', name: '2' }] }, 'm1', { track: 't2', start: 20 })
  doc = placeLine(ask(again.doc, { text: 'new', at: 4, until: 5 }), 'v1', file, { from: 0, length: 1 }).doc
  assert.deepEqual(mediaById(doc, 'm1').transcript, talk().media[0].transcript)
})

test('new narration silences nothing', () => {
  const { doc, over } = placeLine(ask(talk(), { text: 'And so it began', at: 12 }), 'v1', file, { from: 0, length: 5 })
  assert.equal(over, 0)
  assert.ok(doc.items.filter(item => item.kind === 'clip').every(clip => !clip.props?.muted))
  assert.equal(besideLine(talk(), { at: 3 }).media.id, 'm1')
})

test('silence and a mouse click around the talking are left out of a take', () => {
  const steps = new Uint8Array(250).fill(4)
  steps[3] = 250
  for (let at = 60; at < 180; at++) steps[at] = at % 25 < 20 ? 200 + at % 40 : 60
  const { from, length } = takeSpan(steps, 5)
  assert.ok(from > 0.95 && from < 1.21, String(from))
  assert.ok(from + length > 3.5 && from + length < 3.9, String(from + length))
  assert.deepEqual(takeSpan(undefined, 5), { from: 0, length: 5 })
})

test('a take is checked by what is heard, forgiving small slips of the listening', () => {
  assert.ok(saidIt('We drove to Ibadan on Friday morning.', 'we drove to ibadan on friday morning'))
  assert.ok(!saidIt('We drove to Ibadan on Friday morning.', 'We drove to Lagos on Sunday morning'))
  assert.ok(!saidIt('Yes', 'No'))
})

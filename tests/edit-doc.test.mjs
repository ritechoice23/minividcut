import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addText, clipAt, cutSourceRanges, deleteItem, editDuration, newEdit, parseEdit, parseEditList, prependHook, rippleDelete,
  serializeEdit, setTransition, sourceToTimeline, splitAt, timelineCaptions, timelineToSource, timelineWords, toggleEffect,
  upsertEditMeta, metaOf, updateItem, videoClips, textItems,
} from '../src/edit-doc.ts'

const word = (text, start, end) => ({ text, start, end })
const cue = (...words) => ({ start: words[0].start, end: words.at(-1).end, text: words.map(item => item.text).join(' '), words })
const source = { path: 'C:/v.mp4', name: 'v.mp4', duration: 100, width: 1080, height: 1920 }
const base = () => newEdit({ id: 'e1', name: 'Test', source, transcript: [cue(word('hello', 1, 1.5), word('there', 1.6, 2), word('friend', 50, 50.5))], now: 1 })
const spans = doc => videoClips(doc).map(item => [item.start, item.length, item.sourceStart])

test('a new edit is one clip covering the whole video', () => {
  const doc = base()
  assert.equal(editDuration(doc), 100)
  assert.deepEqual(spans(doc), [[0, 100, 0]])
  assert.deepEqual(doc.tracks.map(track => track.id), ['text', 'video', 'captions', 'voice'])
})

test('splitting keeps both halves and moves the source start', () => {
  const doc = splitAt(base(), 'i1', 40)
  assert.deepEqual(spans(doc), [[0, 40, 0], [40, 60, 40]])
  assert.equal(splitAt(doc, 'i1', 0.01).items.length, 2, 'too close to an edge')
})

test('ripple delete closes the gap on every track', () => {
  let doc = addText(base(), 60, 'late', 2)
  doc = addText(doc, 20, 'inside', 3)
  doc = rippleDelete(doc, { start: 10, end: 30 })
  assert.deepEqual(spans(doc), [[0, 10, 0], [10, 70, 30]])
  assert.equal(editDuration(doc), 80)
  assert.deepEqual(textItems(doc).map(item => [item.text, item.start]), [['late', 40]])
})

test('text straddling a cut is shortened, not lost', () => {
  let doc = addText(base(), 8, 'span', 6)
  doc = rippleDelete(doc, { start: 10, end: 12 })
  const [item] = textItems(doc)
  assert.equal(item.start, 8)
  assert.ok(Math.abs(item.length - 4) < 1e-9)
})

test('deleting a clip removes it and shifts the rest, but never the last clip', () => {
  let doc = splitAt(splitAt(base(), 'i1', 30), 'i2', 60)
  doc = deleteItem(doc, 'i2')
  assert.deepEqual(spans(doc), [[0, 30, 0], [30, 40, 60]])
  assert.equal(deleteItem(base(), 'i1').items.length, 1)
})

test('a transition belongs to the clip that follows the cut and is dropped by a later cut into it', () => {
  let doc = splitAt(base(), 'i1', 40)
  assert.equal(setTransition(doc, 'i1', { kind: 'crossfade', length: 0.3 }), doc, 'first clip has nothing before it')
  doc = setTransition(doc, 'i2', { kind: 'swipe', length: 9 })
  assert.deepEqual(videoClips(doc)[1].transition, { kind: 'swipe', length: 1.5 })
  const cut = rippleDelete(doc, { start: 41, end: 45 })
  assert.deepEqual(videoClips(cut)[1].transition, { kind: 'swipe', length: 1.5 })
  const intoStart = rippleDelete(doc, { start: 39, end: 45 })
  assert.equal(videoClips(intoStart).find(item => item.start >= 39)?.transition, undefined)
  assert.equal(setTransition(doc, 'i2', null).items.find(item => item.id === 'i2').transition, undefined)
})

test('effects toggle on footage only', () => {
  let doc = toggleEffect(base(), 'i1', 'punch-in')
  assert.deepEqual(videoClips(doc)[0].effects, ['punch-in'])
  doc = toggleEffect(doc, 'i1', 'punch-in')
  assert.deepEqual(videoClips(doc)[0].effects, [])
  doc = addText(doc, 1, 'x')
  assert.equal(toggleEffect(doc, 'i2', 'punch-in'), doc)
})

test('source time and timeline time convert both ways after cuts', () => {
  const doc = rippleDelete(base(), { start: 10, end: 30 })
  assert.equal(timelineToSource(doc, 5), 5)
  assert.equal(timelineToSource(doc, 15), 35)
  assert.deepEqual(sourceToTimeline(doc, { start: 20, end: 40 }), [{ start: 10, end: 20 }])
  assert.equal(clipAt(doc, 999)?.id, videoClips(doc).at(-1).id)
})

test('cutting source ranges works from the last to the first so times stay right', () => {
  const doc = cutSourceRanges(base(), [{ start: 10, end: 20 }, { start: 50, end: 60 }])
  assert.deepEqual(spans(doc), [[0, 10, 0], [10, 30, 20], [40, 40, 60]])
})

test('a hook is copied to the start and everything moves later', () => {
  let doc = addText(base(), 5, 'hi')
  doc = prependHook(doc, { start: 50, end: 54 })
  assert.deepEqual(spans(doc), [[0, 4, 50], [4, 100, 0]])
  assert.equal(textItems(doc)[0].start, 9)
  assert.equal(prependHook(base(), { start: 90, end: 120 }).items.length, 1)
})

test('words and captions follow the edit', () => {
  const doc = cutSourceRanges(base(), [{ start: 10, end: 40 }])
  const words = timelineWords(doc)
  assert.deepEqual(words.map(item => [item.text, item.start]), [['hello', 1], ['there', 1.6], ['friend', 20]])
  assert.equal(timelineCaptions(doc)[0].text, 'hello there friend')
  const cutWord = cutSourceRanges(base(), [{ start: 1.5, end: 3 }])
  assert.deepEqual(timelineWords(cutWord).map(item => item.text), ['hello', 'friend'])
})

test('a sliver left beside a cut is taken with it', () => {
  const doc = rippleDelete(base(), { start: 0.02, end: 30 })
  assert.deepEqual(spans(doc), [[0, 70, 30]])
})

test('text can be edited and is kept inside sane limits', () => {
  let doc = addText(base(), 5, 'a')
  doc = updateItem(doc, 'i2', { text: 'b'.repeat(500), length: 0 })
  const [item] = textItems(doc)
  assert.equal(item.text.length, 200)
  assert.equal(item.length, 0.2)
})

test('an edit survives saving and loading, and a damaged one is refused', () => {
  let doc = splitAt(base(), 'i1', 40)
  doc = setTransition(toggleEffect(doc, 'i1', 'slow-zoom'), 'i2', { kind: 'dip-black', length: 0.4 })
  doc = addText(doc, 3, 'hello')
  const back = parseEdit(serializeEdit(doc))
  assert.deepEqual(back.items, doc.items)
  assert.deepEqual(back.transcript, doc.transcript)
  assert.equal(parseEdit('{'), null)
  assert.equal(parseEdit(JSON.stringify({ ...doc, version: 9 })), null)
  const overlap = { ...doc, items: doc.items.map(item => item.id === 'i2' ? { ...item, start: 10 } : item) }
  assert.equal(parseEdit(JSON.stringify(overlap)), null, 'footage must not overlap')
  const beyond = { ...doc, items: doc.items.map(item => item.id === 'i2' ? { ...item, sourceStart: 99 } : item) }
  assert.equal(parseEdit(JSON.stringify(beyond))?.items.some(item => item.id === 'i2'), false, 'footage past the end of the video is dropped')
})

test('the edit list drops invalid entries and keeps the newest first', () => {
  const list = parseEditList(JSON.stringify([{ id: 'a', name: 'A', updatedAt: 1 }, { id: '../x', name: 'bad' }, { id: 'a', name: 'dup' }, { id: 'b', name: ' ', updatedAt: 3 }, { id: 'c', name: 'C', updatedAt: 5 }]))
  assert.deepEqual(list.map(item => item.id), ['c', 'a'])
  assert.deepEqual(upsertEditMeta(list, { ...metaOf(base()), updatedAt: 9 }).map(item => item.id), ['e1', 'c', 'a'])
})

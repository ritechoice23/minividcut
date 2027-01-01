import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addMedia, addText, addTrack, applyEffectToRange, applyTransitionAt, cutSourceRanges, deleteItem, editDuration, fixCue, freeStart, laneItems,
  metaOf, moveItem, newEdit, parseEdit, parseEditList, placeMedia, prependHook, removeMedia, removeTrack, rippleDelete, serializeEdit,
  setMediaTranscript, setTransition, sourceToTimeline, splitAt, toggleEffect, topVisualAt, trackCaptions, trackWords, updateText, upsertEditMeta,
} from '../src/edit-doc.ts'

const word = (text, start, end) => ({ text, start, end })
const cue = (...words) => ({ start: words[0].start, end: words.at(-1).end, text: words.map(item => item.text).join(' '), words })
const talk = [cue(word('hello', 1, 1.5), word('there', 1.6, 2), word('friend', 50, 50.5))]
const video = { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 100, width: 1080, height: 1920 }
const music = { kind: 'audio', path: 'C:/m.mp3', name: 'm.mp3', duration: 30, width: 0, height: 0 }
const photo = { kind: 'image', path: 'C:/p.png', name: 'p.png', duration: 1, width: 800, height: 600 }

/** An edit with one video (m1) placed whole on track t1 as item i1. */
function base() {
  const empty = newEdit({ id: 'e1', name: 'Test', now: 1 })
  const added = addMedia(empty, { ...video, transcript: talk })
  return placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
}
const spans = (doc, track = 't1') => laneItems(doc, track, 'video').map(item => [item.start, item.length, item.sourceStart])

test('a new edit is empty, with one track, and needs no file', () => {
  const doc = newEdit({ id: 'e', name: '  ', now: 5 })
  assert.deepEqual(doc.tracks, [{ id: 't1', name: 'Track 1' }])
  assert.equal(doc.media.length + doc.items.length, 0)
  assert.equal(doc.name, 'Untitled edit')
  assert.equal(editDuration(doc), 0)
})

test('media is pooled once per file and placed on tracks by kind', () => {
  const first = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), video)
  assert.equal(addMedia(first.doc, video).id, first.id, 'the same file is not added twice')
  const withMusic = addMedia(first.doc, music)
  const withPhoto = addMedia(withMusic.doc, photo)
  let doc = withPhoto.doc
  doc = placeMedia(doc, first.id, { track: 't1', start: 0 }).doc
  doc = placeMedia(doc, withMusic.id, { track: 't1', start: 0 }).doc
  doc = placeMedia(doc, withPhoto.id, { track: 't1', start: 100 }).doc
  assert.deepEqual(doc.items.map(item => [item.kind, item.length]), [['clip', 100], ['audio', 30], ['image', 4]])
  assert.equal(laneItems(doc, 't1', 'audio').length, 1)
  assert.equal(editDuration(doc), 104)
  assert.equal(placeMedia(doc, 'm99', { track: 't1', start: 0 }), null)
  assert.equal(placeMedia(doc, first.id, { track: 'nope', start: 0 }), null)
})

test('an item never lands on top of another on its lane', () => {
  assert.equal(freeStart([{ start: 0, length: 10 }], 5, 3), 10)
  assert.equal(freeStart([{ start: 10, length: 10 }], 5, 8), 5)
  assert.equal(freeStart([], 5, -3), 0)
  const doc = base()
  const again = placeMedia(doc, 'm1', { track: 't1', start: 20 }).doc
  assert.deepEqual(spans(again), [[0, 100, 0], [100, 100, 0]])
})

test('items move along a lane and between tracks, and the first thing on a track loses its transition', () => {
  let doc = splitAt(base(), 'i1', 40)
  doc = setTransition(doc, 'i2', { kind: 'swipe', length: 0.4 })
  const second = addTrack(doc)
  doc = moveItem(second.doc, 'i2', { start: 0, track: second.id })
  assert.equal(doc.items.find(item => item.id === 'i2').track, 't2')
  assert.equal(doc.items.find(item => item.id === 'i2').transition, undefined)
  assert.equal(laneItems(moveItem(doc, 'i1', { start: 5 }), 't1', 'video')[0].start, 5, 'free to slide along its own lane')
  const inFront = topVisualAt(doc, 10)
  assert.equal(inFront.track, 't2', 'a higher track covers a lower one')
  assert.equal(topVisualAt(doc, 70), undefined, 'nothing is showing past the end of the footage')
})

test('tracks are added up to a limit and removed with what is on them, but never the last', () => {
  let doc = base()
  for (let count = 0; count < 20; count++) doc = addTrack(doc)?.doc ?? doc
  assert.equal(doc.tracks.length, 12)
  const trimmed = removeTrack(doc, 't1')
  assert.equal(trimmed.items.length, 0)
  assert.equal(removeTrack(base(), 't1').tracks.length, 1)
})

test('splitting keeps both halves and moves the source start', () => {
  const doc = splitAt(base(), 'i1', 40)
  assert.deepEqual(spans(doc), [[0, 40, 0], [40, 60, 40]])
  assert.equal(splitAt(doc, 'i1', 0.01).items.length, 2, 'too close to an edge')
})

test('ripple delete closes the gap on every track by default', () => {
  let doc = addText(base(), { track: 't1', start: 60 }, 'late', 2).doc
  doc = addText(doc, { track: 't1', start: 20 }, 'inside', 3).doc
  doc = rippleDelete(doc, { start: 10, end: 30 })
  assert.deepEqual(spans(doc), [[0, 10, 0], [10, 70, 30]])
  assert.equal(editDuration(doc), 80)
  assert.deepEqual(laneItems(doc, 't1', 'text').map(item => [item.text, item.start]), [['late', 40]])
})

test('a ripple can be limited to some tracks', () => {
  let doc = addTrack(base()).doc
  doc = addText(doc, { track: 't2', start: 50 }, 'other', 2).doc
  const cut = rippleDelete(doc, { start: 10, end: 30 }, ['t1'])
  assert.equal(laneItems(cut, 't2', 'text')[0].start, 50)
  assert.equal(editDuration(cut), 80 > 52 ? 80 : 52)
})

test('text straddling a cut is shortened, not lost', () => {
  const doc = rippleDelete(addText(base(), { track: 't1', start: 8 }, 'span', 6).doc, { start: 10, end: 12 })
  const [item] = laneItems(doc, 't1', 'text')
  assert.equal(item.start, 8)
  assert.ok(Math.abs(item.length - 4) < 1e-9)
})

test('deleting a clip closes only its own track, text is just removed, and the footage can be deleted entirely', () => {
  let doc = splitAt(splitAt(base(), 'i1', 30), 'i2', 60)
  doc = deleteItem(doc, 'i2')
  assert.deepEqual(spans(doc), [[0, 30, 0], [30, 40, 60]])
  const withText = addText(doc, { track: 't1', start: 5 }, 'x')
  assert.equal(deleteItem(withText.doc, withText.id).items.length, 2)
  assert.deepEqual(deleteItem(base(), 'i1').items, [])
})

test('a transition belongs to the clip after the cut and is dropped by a later cut into it', () => {
  let doc = splitAt(base(), 'i1', 40)
  assert.equal(setTransition(doc, 'i1', { kind: 'crossfade', length: 0.3 }), doc, 'nothing before the first clip')
  doc = setTransition(doc, 'i2', { kind: 'swipe', length: 9 })
  assert.deepEqual(laneItems(doc, 't1', 'video')[1].transition, { kind: 'swipe', length: 1.5 })
  assert.deepEqual(laneItems(rippleDelete(doc, { start: 41, end: 45 }), 't1', 'video')[1].transition, { kind: 'swipe', length: 1.5 })
  assert.equal(laneItems(rippleDelete(doc, { start: 39, end: 45 }), 't1', 'video').find(item => item.start >= 39)?.transition, undefined)
  assert.equal(setTransition(doc, 'i2', null).items.find(item => item.id === 'i2').transition, undefined)
})

test('effects toggle on pictures only', () => {
  let doc = toggleEffect(base(), 'i1', 'punch-in')
  assert.deepEqual(doc.items[0].effects, ['punch-in'])
  doc = toggleEffect(doc, 'i1', 'punch-in')
  assert.deepEqual(doc.items[0].effects, [])
  const text = addText(doc, { track: 't1', start: 1 }, 'x')
  assert.equal(toggleEffect(text.doc, text.id, 'punch-in'), text.doc)
})

test('media ranges map to the timeline wherever they are used, and cutting them works last to first', () => {
  const doc = rippleDelete(base(), { start: 10, end: 30 })
  assert.deepEqual(sourceToTimeline(doc, 'm1', { start: 20, end: 40 }), [{ start: 10, end: 20 }])
  const cut = cutSourceRanges(base(), 'm1', [{ start: 10, end: 20 }, { start: 50, end: 60 }])
  assert.deepEqual(spans(cut), [[0, 10, 0], [10, 30, 20], [40, 40, 60]])
})

test('a hook is copied to the start and everything moves later', () => {
  let doc = addText(base(), { track: 't1', start: 5 }, 'hi').doc
  doc = prependHook(doc, 'm1', { start: 50, end: 54 })
  assert.deepEqual(spans(doc), [[0, 4, 50], [4, 100, 0]])
  assert.equal(laneItems(doc, 't1', 'text')[0].start, 9)
  assert.equal(prependHook(base(), 'm1', { start: 90, end: 120 }).items.length, 1)
})

test('words and captions come from each track’s own footage and follow the edit', () => {
  const doc = cutSourceRanges(base(), 'm1', [{ start: 10, end: 40 }])
  assert.deepEqual(trackWords(doc, 't1').map(item => [item.text, item.start]), [['hello', 1], ['there', 1.6], ['friend', 20]])
  assert.deepEqual(trackCaptions(doc, 't1').map(line => line.text), ['hello there', 'friend'], 'a long silence ends a caption')
  assert.deepEqual(trackWords(addTrack(doc).doc, 't2'), [])
  const noWords = cutSourceRanges(base(), 'm1', [{ start: 1.5, end: 3 }])
  assert.deepEqual(trackWords(noWords, 't1').map(item => item.text), ['hello', 'friend'])
})

test('a sliver left beside a cut is taken with it', () => {
  assert.deepEqual(spans(rippleDelete(base(), { start: 0.02, end: 30 })), [[0, 70, 30]])
})

test('an effect can be given to part of a media, splitting the clip at its edges', () => {
  const doc = applyEffectToRange(base(), 'm1', { start: 20, end: 30 }, 'punch-in')
  const clips = laneItems(doc, 't1', 'video')
  assert.deepEqual(clips.map(item => [item.start, item.length]), [[0, 20], [20, 10], [30, 70]])
  assert.deepEqual(clips.map(item => item.effects.length), [0, 1, 0])
  const again = applyEffectToRange(doc, 'm1', { start: 20, end: 30 }, 'punch-in')
  assert.deepEqual(laneItems(again, 't1', 'video')[1].effects, ['punch-in'], 'asking twice does not toggle it off')
})

test('a transition can be started at a moment of the media', () => {
  const doc = applyTransitionAt(base(), 'm1', 40, { kind: 'dip-black', length: 0.5 })
  const clips = laneItems(doc, 't1', 'video')
  assert.deepEqual(clips.map(item => item.start), [0, 40])
  assert.equal(clips[1].transition.kind, 'dip-black')
  assert.equal(applyTransitionAt(base(), 'm1', 0, { kind: 'dip-black', length: 0.5 }).items[0].transition, undefined)
})

test('a transcript line can be corrected and the captions follow', () => {
  const doc = fixCue(base(), 'm1', { start: 1, end: 50.5 }, 'Hello dear friend')
  assert.deepEqual(trackWords(doc, 't1').map(item => item.text), ['Hello', 'dear', 'friend'])
  const untouched = base()
  assert.equal(fixCue(untouched, 'm1', { start: 7, end: 8 }, 'x'), untouched, 'a line that is not in the transcript changes nothing')
  assert.equal(setMediaTranscript(base(), 'm1', []).media[0].transcript.length, 0)
})

test('text can be edited and is kept inside sane limits', () => {
  const added = addText(base(), { track: 't1', start: 5 }, 'a')
  const doc = updateText(added.doc, added.id, { text: 'b'.repeat(500), length: 0 })
  const [item] = laneItems(doc, 't1', 'text')
  assert.equal(item.text.length, 200)
  assert.equal(item.length, 0.2)
})

test('media in use cannot be removed from the pool', () => {
  assert.equal(removeMedia(base(), 'm1').media.length, 1)
  assert.equal(removeMedia(deleteItem(base(), 'i1'), 'm1').media.length, 0)
})

test('an edit survives saving and loading, and a damaged one is refused', () => {
  let doc = splitAt(base(), 'i1', 40)
  doc = setTransition(toggleEffect(doc, 'i1', 'slow-zoom'), 'i2', { kind: 'dip-black', length: 0.4 })
  doc = addText(doc, { track: 't1', start: 3 }, 'hello').doc
  const back = parseEdit(serializeEdit(doc))
  assert.deepEqual(back.items, doc.items)
  assert.deepEqual(back.media, doc.media)
  assert.equal(parseEdit('{'), null)
  assert.equal(parseEdit(JSON.stringify({ ...doc, version: 9 })), null)
  assert.equal(parseEdit(JSON.stringify({ ...doc, tracks: [] })), null)
  const overlap = { ...doc, items: doc.items.map(item => item.id === 'i2' ? { ...item, start: 10 } : item) }
  assert.equal(parseEdit(JSON.stringify(overlap)).items.some(item => item.id === 'i2'), false, 'an overlapping item is dropped')
  const beyond = { ...doc, items: doc.items.map(item => item.id === 'i2' ? { ...item, sourceStart: 99 } : item) }
  assert.equal(parseEdit(JSON.stringify(beyond)).items.some(item => item.id === 'i2'), false, 'footage past the end of its media is dropped')
  const lost = { ...doc, items: doc.items.map(item => item.id === 'i2' ? { ...item, media: 'm9' } : item) }
  assert.equal(parseEdit(JSON.stringify(lost)).items.some(item => item.id === 'i2'), false, 'an item whose media is gone is dropped')
})

test('the edit list drops invalid entries and keeps the newest first', () => {
  const list = parseEditList(JSON.stringify([{ id: 'a', name: 'A', updatedAt: 1 }, { id: '../x', name: 'bad' }, { id: 'a', name: 'dup' }, { id: 'b', name: ' ', updatedAt: 3 }, { id: 'c', name: 'C', updatedAt: 5 }]))
  assert.deepEqual(list.map(item => item.id), ['c', 'a'])
  assert.deepEqual(upsertEditMeta(list, { ...metaOf(base()), updatedAt: 9 }).map(item => item.id), ['e1', 'c', 'a'])
  assert.deepEqual([metaOf(base()).media, metaOf(base()).tracks, metaOf(base()).duration], [1, 1, 100])
})

test('an item that ends past the last picture reports how far', async () => {
  const { overhang } = await import('../src/edit-doc.ts')
  const picture = { kind: 'clip', start: 0, length: 6.73 }
  const doc = { items: [picture] }
  assert.ok(Math.abs(overhang(doc, { start: 1.8, length: 100 }) - 95.07) < 1e-9)
  assert.equal(overhang(doc, { start: 1, length: 2 }), 0)
  assert.equal(overhang({ items: [] }, { start: 0, length: 5 }), 0)
})

test('a transition never lasts longer than half of the shot it opens, even for a very short shot', () => {
  let doc = splitAt(base(), 'i1', 40)
  doc = splitAt(doc, 'i2', 40.1)
  const short = setTransition(doc, 'i2', { kind: 'crossfade', length: 1 }).items.find(item => item.id === 'i2')
  assert.ok(short.length < 0.11)
  assert.ok(short.transition.length <= short.length / 2 + 1e-9)
})

test('splitting through a word leaves that word once, so its caption is not doubled', () => {
  const doc = splitAt(base(), 'i1', 1.8)
  const words = trackWords(doc, 't1')
  assert.equal(words.filter(item => item.text === 'there').length, 1)
  assert.deepEqual(words.map(item => item.text), ['hello', 'there', 'friend'])
  assert.deepEqual(trackCaptions(doc, 't1').map(line => line.text), ['hello there', 'friend'], 'a long silence ends a caption')
})

test('captions that only have whole-line timing are shown one at a time, never merged', () => {
  const lines = [{ text: 'First caption.', start: 0, end: 2 }, { text: 'Second caption.', start: 2, end: 4 }, { text: 'Third one here', start: 4, end: 6 }]
  const doc = placeMedia(addMedia(newEdit({ id: 'e2', name: 'T', now: 1 }), { ...video, transcript: lines }).doc, 'm1', { track: 't1', start: 0 }).doc
  assert.deepEqual(trackCaptions(doc, 't1').map(item => [item.text, item.start, item.end]), [['First caption.', 0, 2], ['Second caption.', 2, 4], ['Third one here', 4, 6]])
})

const parseReport = async raw => (await import('../src/edit-doc.ts')).parseEditReport(raw)

test('parseEditReport reports no drops for a valid saved edit and matches parseEdit', async () => {
  const raw = serializeEdit(base())
  const report = await parseReport(raw)
  assert.equal(report.dropped, 0)
  assert.deepEqual(report.doc, parseEdit(raw))
})

test('parseEditReport counts a same-lane overlap as dropped and keeps the parseEdit doc', async () => {
  const doc = splitAt(base(), 'i1', 40)
  const overlap = { ...doc, items: doc.items.map(item => item.id === 'i2' ? { ...item, start: 10 } : item) }
  const raw = JSON.stringify(overlap)
  const report = await parseReport(raw)
  assert.equal(report.dropped, 1)
  assert.deepEqual(report.doc, parseEdit(raw))
  assert.equal(report.doc.items.some(item => item.id === 'i2'), false, 'the overlapping item is the one dropped')
})

test('parseEditReport counts a duplicate id, an item with unknown media, and a non-object entry', async () => {
  const saved = JSON.parse(serializeEdit(base()))
  const duplicate = { ...saved, items: [...saved.items, { ...saved.items[0], start: 100, length: 10, sourceStart: 0 }] }
  const duplicateReport = await parseReport(JSON.stringify(duplicate))
  assert.equal(duplicateReport.dropped, 1)
  assert.deepEqual(duplicateReport.doc.items.map(item => item.id), ['i1'])
  const unknownMedia = { ...saved, items: [...saved.items, { ...saved.items[0], id: 'i2', start: 100, length: 10, sourceStart: 0, media: 'm9' }] }
  const unknownReport = await parseReport(JSON.stringify(unknownMedia))
  assert.equal(unknownReport.dropped, 1)
  assert.deepEqual(unknownReport.doc.items.map(item => item.id), ['i1'])
  const combined = { ...saved, items: [...saved.items, { ...saved.items[0], start: 100, length: 10, sourceStart: 0 }, { ...saved.items[0], id: 'i2', start: 110, length: 10, sourceStart: 0, media: 'm9' }, 42, null] }
  const combinedReport = await parseReport(JSON.stringify(combined))
  assert.equal(combinedReport.dropped, 4)
  assert.deepEqual(combinedReport.doc, parseEdit(JSON.stringify(combined)))
})

test('parseEditReport returns doc null and dropped 0 for garbage, null, a wrong version, and outright rejections', async () => {
  assert.deepEqual(await parseReport('{'), { doc: null, dropped: 0 })
  assert.deepEqual(await parseReport(null), { doc: null, dropped: 0 })
  const doc = base()
  assert.deepEqual(await parseReport(JSON.stringify({ ...doc, version: 9 })), { doc: null, dropped: 0 })
  assert.deepEqual(await parseReport(JSON.stringify({ ...doc, tracks: [] })), { doc: null, dropped: 0 }, 'a track parse failure is not an item drop')
  const tooMany = { ...doc, items: Array.from({ length: 2001 }, () => doc.items[0]) }
  assert.deepEqual(await parseReport(JSON.stringify(tooMany)), { doc: null, dropped: 0 }, 'over MAX_EDIT_ITEMS is an outright rejection')
})

test('parseEditReport still returns a doc when its only item is dropped', async () => {
  const doc = base()
  const droppedOnly = { ...doc, items: doc.items.map(item => ({ ...item, media: 'm9' })) }
  const raw = JSON.stringify(droppedOnly)
  const report = await parseReport(raw)
  assert.ok(report.doc)
  assert.equal(report.dropped, 1)
  assert.deepEqual(report.doc.items, [])
  assert.deepEqual(report.doc, parseEdit(raw))
})

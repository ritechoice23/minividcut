// Mistakes found by reading the whole editor again: each once lost words, footage or a person's own settings.
import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, addText, addTrack, parseEdit, serializeEdit, rippleDelete, sourceToTimeline, splitAt } from '../src/edit-doc.ts'
import { dropLine, replaceWords, writeLine } from '../src/edit-words.ts'
import { replaceInCues } from '../src/replace-words.ts'
import { matchedTime } from '../src/edit-director.ts'
import { matchVolume } from '../src/agent-tools/moves.ts'
import { saveDraft, cutOffRun } from '../src/agent-tools/keep.ts'
import { rippleRemove } from '../src/edit-markers.ts'
import { runAction } from '../src/edit-actions.ts'
import { setProps } from '../src/edit-render.ts'
import { titleLetters } from '../src/edit-title-styles.ts'

const footage = (duration = 20, name = 'Talk') => ({ kind: 'video', name, path: `${name}.mp4`, width: 640, height: 360, duration })
function edit(...files) {
  let doc = newEdit({ id: 'e', name: 'Edit', now: 1 })
  let start = 0
  for (const file of files) {
    const added = addMedia(doc, file)
    doc = placeMedia(added.doc, added.id, { track: 't1', start }).doc
    start += file.duration
  }
  return doc
}
const cue = (start, end, text) => ({ start, end, text })
const spoken = (doc, more) => ({ ...doc, media: doc.media.map((media, at) => at ? media : { ...media, ...more }) })

test('a line taken out of the captions goes from every language, so the edit still saves', () => {
  const lines = [cue(0, 1, 'um'), cue(2, 3, 'hello there')]
  const said = { transcript: lines, translations: [{ language: 'French', cues: [cue(0, 1, 'euh'), cue(2, 3, 'bonjour')] }] }
  for (const [language, word] of [[undefined, 'um'], ['French', 'euh']]) {
    const { doc, count } = replaceWords(spoken(edit(footage()), { ...said, ...(language ? { language } : {}) }), word, '')
    assert.equal(count, 1)
    assert.deepEqual(parseEdit(serializeEdit(doc)).media[0].translations[0].cues.map(line => line.text), ['bonjour'])
    assert.equal(doc.media[0].transcript.length, 1)
  }
})

test('more words than before stay inside the lines they replace', () => {
  const { cues } = replaceInCues([cue(0, 1, 'hello'), cue(10, 11, 'there')], 'hello there', 'one two three')
  const words = cues.flatMap(line => line.words ?? [line])
  assert.equal(cues.map(line => line.text).join(' '), 'one two three')
  for (const word of words) assert.ok(word.end > word.start && ((word.start >= 0 && word.end <= 1) || (word.start >= 10 && word.end <= 11)), JSON.stringify(word))
  const timed = [{ ...cue(0, 1, 'a'), words: [cue(0, 1, 'a')] }, { ...cue(10, 11, 'b'), words: [cue(10, 11, 'b')] }]
  const spread = replaceInCues(timed, 'a b', 'one two three').cues.flatMap(line => line.words)
  assert.ok(spread.every(word => word.end - word.start > 0.3), JSON.stringify(spread))
})

test('movement goes on where it was after a stretch is cut from inside a shot', () => {
  const doc = edit(footage())
  const moving = setProps(doc, doc.items[0].id, { motion: [{ at: 0, x: 0, y: 0, scale: 100 }, { at: 20, x: 100, y: 0, scale: 100 }] })
  const after = rippleDelete(moving, { start: 5, end: 10 }).items[1]
  assert.deepEqual(after.props.motion, splitAt(moving, doc.items[0].id, 10).items[1].props.motion)
  assert.ok(Math.abs(after.props.motion[0].x - 50) < 1e-6)
})

test('changing a reversed or held shot leaves the playhead where it was', () => {
  const doc = edit(footage())
  const id = doc.items[0].id
  for (const props of [{ reverse: true }, { freeze: true }]) {
    const before = setProps(doc, id, props)
    assert.ok(Math.abs(matchedTime(before, setProps(before, id, { gain: -3 }), 5) - 5) < 1e-6, JSON.stringify(props))
  }
})

test('a moment of a reversed shot is found where it is shown', () => {
  const doc = edit(footage())
  const back = setProps(doc, doc.items[0].id, { reverse: true })
  assert.deepEqual(sourceToTimeline(back, doc.media[0].id, { start: 0, end: 2 }), [{ start: 18, end: 20 }])
  assert.deepEqual(sourceToTimeline(setProps(doc, doc.items[0].id, { freeze: true }), doc.media[0].id, { start: 0, end: 2 }), [])
})

test('matching the volume counts what was already set, and does nothing the second time', async () => {
  let doc = edit(footage(20, 'Loud'), footage(20, 'Quiet'))
  doc = { ...doc, media: doc.media.map(media => ({ ...media, transcript: [cue(0, 1, 'hi')] })) }
  const levels = { [doc.media[0].id]: -12, [doc.media[1].id]: -20 }
  const first = await matchVolume(setProps(doc, doc.items[0].id, { gain: -3 }), async file => levels[file])
  assert.equal(first.doc.items[0].props.gain, -8)
  await assert.rejects(matchVolume(first.doc, async file => levels[file]), /already about as loud/)
})

test('a draft with a translation comes back whole after a restart', () => {
  const kept = new Map()
  const store = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) }
  const start = spoken(edit(footage()), { transcript: [cue(0, 1, 'hi')] })
  const draft = spoken(start, { language: 'French', translations: [{ language: 'French', cues: [cue(0, 1, 'salut')] }] })
  saveDraft(store, start, draft, 'Translate', 1, true)
  assert.deepEqual(cutOffRun(store, start).draft.media, draft.media)
})

test('closing the gap of a title leaves the footage under it alone', () => {
  const doc = edit(footage(5, 'A'), footage(5, 'B'))
  const titled = addText(doc, { track: 't1', start: 1 })
  assert.deepEqual(rippleRemove(titled.doc, titled.id).items.map(item => item.start), [0, 5])
})

test('a faster shot moves staggered pictures up only as far as there is room', () => {
  let doc = edit(footage(10, 'A'), footage(10, 'B'))
  const over = addTrack(doc)
  const track = over.doc.tracks.at(-1).id
  const extra = addMedia(over.doc, footage(4, 'C'))
  doc = placeMedia(extra.doc, extra.id, { track, start: 7 }).doc
  doc = placeMedia(doc, extra.id, { track, start: 12 }).doc
  const starts = id => runAction('set-speed', { doc, time: 0, selection: [] }, { item: id, rate: 2 }).doc.items.map(item => item.start)
  assert.deepEqual(starts(doc.items[0].id), [0, 5, 7, 11])
})

test('noise clean-up out of range is refused instead of making an edit that cannot be saved', () => {
  const doc = edit(footage())
  assert.throws(() => runAction('set-enhance', { doc, time: 0, selection: [doc.items[0].id] }, { strength: 50 }), /3 to 30/)
})

test('one caption line is written or taken out in the language in use, and the edit still saves', () => {
  const said = { transcript: [cue(0, 1, 'um'), cue(2, 3, 'hello there')], translations: [{ language: 'French', cues: [cue(0, 1, 'euh'), cue(2, 3, 'bonjour')] }] }
  const heard = spoken(edit(footage()), said)
  const id = heard.media[0].id
  const fixed = writeLine(heard, id, 1, '  hello  John ')
  assert.equal(fixed.media[0].transcript[1].text, 'hello John')
  assert.deepEqual([fixed.media[0].transcript[1].start, fixed.media[0].transcript[1].end], [2, 3])
  assert.equal(fixed.media[0].translations[0].cues[1].text, 'bonjour')
  assert.equal(writeLine(heard, id, 1, '  '), heard, 'emptying a line by mistake loses nothing')
  assert.equal(writeLine(heard, id, 9, 'x'), heard)
  const french = { ...heard, media: heard.media.map(media => ({ ...media, language: 'French' })) }
  const salut = writeLine(french, id, 1, 'salut')
  assert.deepEqual([salut.media[0].transcript[1].text, salut.media[0].translations[0].cues[1].text], ['hello there', 'salut'])
  const less = dropLine(french, id, 0)
  assert.deepEqual([less.media[0].transcript.length, less.media[0].translations[0].cues.length], [1, 1])
  assert.ok(parseEdit(serializeEdit(less)))
})

test('a title shows the letters its style brings until they are set', () => {
  assert.deepEqual(titleLetters(), { font: 'Arial', italic: false, weight: 'Black' })
  assert.deepEqual(titleLetters('Journal'), { font: 'Georgia', italic: true, weight: 'Black' })
  assert.deepEqual(titleLetters('Light and wide'), { font: 'Segoe UI', italic: false, weight: 'Light' })
})

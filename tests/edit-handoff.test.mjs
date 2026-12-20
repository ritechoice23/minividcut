import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareHandoff, editFromShort } from '../src/edit-handoff.ts'
import { editDuration, parseEdit, serializeEdit, trackWords } from '../src/edit-doc.ts'

const word = (text, start, end) => ({ text, start, end })
const cue = (...words) => ({ start: words[0].start, end: words.at(-1).end, text: words.map((w) => w.text).join(' '), words })
const clip = { id: 4, start: 30, end: 34 }
const source = [word('unrelated', 0, 10), word('original', 31, 32), word('outside', 34, 40)]
const input = { id: 'e1', name: 'My scene', now: 1 }
const short = { path: 'C:/edit-clips/short.mp4', width: 1920, height: 1080, duration: 4 }

test('opening a short keeps edited captions, and only standalone footage survives save and reopen', () => {
  const words = [word('uncorrected', 31, 32), word('line', 32, 33)]
  const captions = { style: { preset: 'boxed' }, cues: [{ ...cue(...words), text: 'edited line' }] }
  const selection = prepareHandoff({ ...clip, captions }, null, 100, source)
  assert.deepEqual(selection.parts, [{ start: 30, end: 34 }])
  const doc = parseEdit(serializeEdit(editFromShort(input, 'landscape', short, selection)))
  assert.equal(doc.format, 'landscape')
  assert.equal(doc.media.length, 1)
  assert.equal(doc.media[0].path, short.path)
  assert.equal(editDuration(doc), 4)
  assert.equal(doc.items.length, 1)
  assert.equal(doc.items[0].start, 0)
  assert.equal(doc.items[0].sourceStart, 0)
  assert.equal(doc.items[0].props.caption, 'Soft box')
  assert.deepEqual(trackWords(doc, 't1'), [word('edited', 1, 2), word('line', 2, 3)])
  assert.equal(words[0].start, 31)
})

test('segment boundaries and project deletes rebase word times on the same clock as the joined video', () => {
  const segments = [
    { start: 30, end: 32 },
    { start: 33, end: 34 },
  ]
  const track = [
    cue(
      word('before', 29, 30),
      word('first', 30, 31),
      word('cut', 31, 32),
      word('gap', 32, 33),
      word('second', 33, 34),
      word('after', 34, 35),
    ),
  ]
  const selection = prepareHandoff(
    { ...clip, segments },
    [
      { start: 0, end: 31 },
      { start: 32, end: 100 },
    ],
    100,
    track,
  )
  assert.deepEqual(selection.parts, [
    { start: 30, end: 31 },
    { start: 33, end: 34 },
  ])
  assert.deepEqual(selection.cues, [cue(word('first', 0, 1)), cue(word('second', 1, 2))])
  assert.equal(prepareHandoff(clip, [{ start: 0, end: 10 }], 100, track), null)
})

test('transcript fallback respects boundaries, explicit empty captions and silent clips', () => {
  assert.deepEqual(prepareHandoff(clip, null, 100, source).cues, [word('original', 1, 2)])
  assert.deepEqual(prepareHandoff({ ...clip, captions: { style: {}, cues: [] } }, null, 100, source).cues, [])
  const doc = editFromShort(input, 'portrait', short, prepareHandoff(clip, null, 100, []))
  assert.deepEqual(doc.media[0].transcript, [])
  assert.equal(doc.items[0].props, undefined)
})

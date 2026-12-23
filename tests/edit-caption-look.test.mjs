import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMedia, newEdit, placeMedia, setMediaTranscript } from '../src/edit-doc.ts'
import { runAction } from '../src/edit-actions.ts'
import { properties } from '../src/edit-properties.ts'
import { captionLook, captionStyles, captionText, withCaptionStyle } from '../src/edit-caption-look.ts'
import { spokenWords, wordsShown } from '../src/edit-caption-canvas.ts'
import { toolList } from '../src/agent-tools/catalog.ts'

function base() {
  let doc = newEdit({ id: 'e', name: 'talk', now: 1 })
  const added = addMedia(doc, { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 20, width: 1920, height: 1080, transcript: [] })
  doc = setMediaTranscript(added.doc, added.id, [{ start: 0, end: 2, text: 'let us pray' }])
  for (const start of [0, 20]) doc = placeMedia(doc, added.id, { track: doc.tracks[0].id, start })?.doc ?? doc
  return doc
}
const ctx = (doc, selection = []) => ({ doc, time: 0, selection })

test('captions can be put in capitals on every clip without touching the words', () => {
  const doc = base()
  const next = runAction('set-captions', ctx(doc), { letters: 'uppercase' }).doc
  assert.deepEqual(next.items.map(item => item.props.captionCase), next.items.map(() => 'Uppercase'))
  assert.deepEqual(next.media, doc.media)
  assert.equal(captionText('Let us “pray”', 'Uppercase'), 'LET US “PRAY”')
  assert.equal(captionText('let us “pray” o’clock', 'Title case'), 'Let Us “Pray” O’clock')
})

test('the assistant is offered the caption settings and told about capitals', () => {
  const tool = toolList(false).find(entry => entry.name === 'set-captions')
  assert.match(JSON.stringify(tool), /uppercase/i)
})

test('several caption settings change together and bad ones are refused', () => {
  const next = runAction('set-captions', ctx(base()), { item: 'i1', color: 'yellow', words: 3, position: 50, box: 80 }).doc
  assert.equal(next.items[0].props.captionY, 50)
  assert.equal(next.items[0].props.captionColor, '#ffd84d')
  assert.equal(next.items[1].props?.captionY, undefined, 'only the clip that was named')
  assert.throws(() => runAction('set-captions', ctx(base()), {}), /Say what to change/)
  assert.throws(() => runAction('set-captions', ctx(base()), { position: 120 }), /position goes from/)
})

test('picking a style takes its colours but keeps capitals, size and place', () => {
  const props = withCaptionStyle({ caption: 'Serif', captionCase: 'Uppercase', captionSize: 130, captionY: 20, captionColor: '#ff0000', scale: 90 }, 'Bold yellow')
  assert.deepEqual(props, { caption: 'Bold yellow', captionCase: 'Uppercase', captionSize: 130, captionY: 20, scale: 90 })
  assert.equal(captionLook(props).color, '#ffda55')
})

test('every caption style is saved and opened again with its settings', () => {
  for (const style of captionStyles) assert.equal(properties({ caption: style }).caption, style)
  const set = { captionFont: 'Impact', captionCase: 'Uppercase', captionWords: 3, captionY: 50, captionBox: 80, captionBoxColor: '#112233', captionItalic: true, captionMotion: 'Pop', captionEmphasis: 'Box' }
  assert.deepEqual(properties(set), set)
  assert.throws(() => properties({ captionFont: 'Nope' }))
  assert.equal(captionLook({ caption: 'Minimal', captionSize: 200 }).size, 158, 'size is against the size of the style')
})

test('a few words at a time are even groups that follow the voice', () => {
  const words = spokenWords([{ text: 'one two three four five six seven', start: 0, end: 7 }])
  assert.equal(words.length, 7)
  assert.ok(Math.abs(words[6].end - 7) < 1e-9)
  assert.deepEqual([0, 3, 6.9].map(time => wordsShown(words, 3, time).length), [2, 3, 2])
  const single = spokenWords([{ text: 'hi', start: 1, end: 1.2 }, { text: 'you', start: 3, end: 3.4 }])
  assert.equal(wordsShown(single, 1, 2)[0].text, 'hi', 'no gap between words')
})

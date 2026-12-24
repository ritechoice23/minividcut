import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { newEdit, addMedia, addTrack, placeMedia, trackWords, parseEdit, serializeEdit } from '../src/edit-doc.ts'
import { setProps } from '../src/edit-render.ts'
import { importedSpeech, attachSpeech, placeTitle, inspectorTabs, itemTabs, lookOf, looks, resetItem, resetTab, setLook, stackEffects } from '../src/edit-workspace.ts'

const view = readFileSync(new URL('../src/EditsView.tsx', import.meta.url), 'utf8')

test('the editor is one workspace: no mode switch, the chat and the inspector are always there', () => {
  assert.ok(!/Manual edit|AI edit<\/button>|switchMode|setManual/.test(view), 'no AI/Manual mode switch')
  assert.match(view, /className="edit-inspect"/)
  assert.match(view, /role="toolbar" aria-label="Edit tools"/)
  assert.match(view, /<EditAssistant /)
})

const base = newEdit({ id: 'edit', name: 'Sample', now: 1 })
const file = { kind: 'video', name: 'a.mp4', path: 'a.mp4', width: 640, height: 360, duration: 5 }
const { doc, id } = addMedia(base, file)
const cues = [{ start: 0.25, end: 1, text: 'hello' }]

test('only new speech sources without captions enter the background queue', () => {
  const image = addMedia(doc, { ...file, path: 'pic.png', kind: 'image' }).doc
  const heard = addMedia(image, { ...file, path: 'b.mp4', transcript: cues }).doc
  const audio = addMedia(heard, { ...file, path: 'voice.wav', kind: 'audio' }).doc
  assert.deepEqual(importedSpeech(base, audio).map(m => m.path), ['a.mp4', 'voice.wav'])
  assert.deepEqual(importedSpeech(doc, heard), [])
})

test('captions follow placement whether transcription finishes before or after the drop', () => {
  const place = d => placeMedia(d, id, { track: 't1', start: 3 }).doc
  const hear = d => attachSpeech(d, doc.id, doc.media[0], cues)
  for (const result of [place(hear(doc)), hear(place(doc))]) {
    assert.equal(trackWords(result, 't1')[0].start, 3.25)
    assert.equal(trackWords(result, 't1')[0].text.trim(), 'hello')
  }
  for (const changed of [base, { ...doc, id: 'other' }, addMedia(base, { ...file, path: 'other' }).doc, hear(doc)]) {
    assert.equal(hear(changed), changed)
  }
})

test('a title drops over video on the chosen track without adding a title track', () => {
  const track = addTrack(doc)
  const where = { track: track.id, start: 1 }
  const video = placeMedia(track.doc, id, where).doc
  const title = placeTitle(video, 'Journal', where)
  const restored = parseEdit(serializeEdit(title.doc))
  assert.deepEqual(restored.items.map(i => [i.kind, i.track, i.start]), [['clip', track.id, 1], ['text', track.id, 1]])
  assert.equal(title.doc.tracks.length, 2)
  assert.equal(title.doc.items.at(-1).props.title, 'Journal')
  assert.equal(title.doc.items.at(-1).track, track.id)
  assert.equal(title.doc.items.at(-1).start, 1)
  assert.equal(placeTitle(video, 'unknown', where), null)
  assert.equal(placeTitle({ ...video, tracks: video.tracks.map(t => ({ ...t, locked: true })) }, 'Bold', where), null)
})

test('inspector tabs fit the selected item', () => {
  assert.ok(inspectorTabs('clip').includes('Audio'))
  assert.ok(inspectorTabs('image').includes('Colors'))
  assert.ok(!inspectorTabs('image').includes('Audio'))
  assert.equal(inspectorTabs('text')[0], 'Text')
  assert.ok(!inspectorTabs('audio').includes('Layout'))
  assert.ok(!itemTabs({ kind: 'clip' }).includes('Design'))
  assert.ok(itemTabs({ kind: 'clip', design: [{}] }).includes('Design'))
})

function clipOnTimeline() {
  const added = addMedia(newEdit({ id: 'look', name: 'Look', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 10, width: 1920, height: 1080, transcript: [] })
  return placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
}
const clipOf = doc => doc.items.find(item => item.kind === 'clip')

test('a shot has one colour look, whether it is a filter or a colour effect', () => {
  const doc = clipOnTimeline()
  const id = clipOf(doc).id
  const glowing = { ...doc, items: doc.items.map(item => ({ ...item, effects: ['glow'] })) }
  const noir = setLook(glowing, id, 'Noir')
  assert.equal(lookOf(clipOf(noir)), 'Noir')
  const grey = setLook(noir, id, 'Black & white')
  assert.equal(lookOf(clipOf(grey)), 'Black & white')
  assert.equal(clipOf(grey).props.filter, undefined)
  assert.deepEqual(clipOf(grey).effects, ['glow', 'black-white'])
  assert.deepEqual(clipOf(setLook(grey, id, '')).effects, ['glow'])
  // An edit saved when these were plain effects shows them as its look.
  assert.equal(lookOf({ ...clipOf(doc), effects: ['colour-pop'] }), 'Color pop')
  assert.ok(looks.includes('Color pop') && !stackEffects.some(effect => effect.kind === 'colour-pop'))
})

test('resetting a tab leaves the other tabs alone', () => {
  const doc = clipOnTimeline()
  const id = clipOf(doc).id
  for (const tab of inspectorTabs('clip')) assert.equal(resetTab(doc, id, tab), doc, `${tab} has nothing to reset`)
  let busy = setProps(doc, id, { scale: 150, filter: 'Noir', gain: -6, animation: 'Fade', rate: 2 })
  busy = { ...busy, items: busy.items.map(item => ({ ...item, effects: ['glow', 'black-white'] })) }
  assert.deepEqual(clipOf(resetTab(busy, id, 'Layout')).props, { filter: 'Noir', gain: -6, animation: 'Fade', rate: 2 })
  assert.deepEqual(clipOf(resetTab(busy, id, 'Effects')).effects, ['black-white'])
  assert.deepEqual(clipOf(resetTab(busy, id, 'Colors')).effects, ['glow'])
  const timing = clipOf(resetTab(busy, id, 'Timing'))
  assert.equal(timing.length, 10)
  assert.equal(timing.props.rate, undefined)
  assert.equal(clipOf(resetItem(busy, id)).props, undefined)
})

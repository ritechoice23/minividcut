import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareHandoff, editFromShort, resolveExtras } from '../src/edit-handoff.ts'
import { frameLayers, compileMix } from '../src/edit-render.ts'
import { splitAt } from '../src/edit-doc.ts'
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

const intro = { path: 'card.png', name: 'Card', transition: 'fade', duration: 2, position: { x: 0, y: 50 } }
const outro = { path: 'closing.mp4', name: 'Closing', transition: 'slide' }
const mix = { track: { kind: 'file', path: 'song.wav', name: 'Tune' }, start: 1.5, volume: 25, fade: true }
const probe = async (path) => ({
  path,
  name: path,
  width: 800,
  height: 800,
  duration: 2,
  kind: path === intro.path ? 'image' : path === outro.path ? 'video' : 'audio',
})
test('editable bookends, artwork, captions and looping music survive a round trip', async () => {
  const design = [
    {
      kind: 'text',
      id: 'a',
      text: 'First title',
      font: 'Georgia',
      size: 0.08,
      x: 0.5,
      y: 0.2,
      color: '#553311',
      opacity: 0.75,
    },
    { kind: 'shape', id: 'a', shape: 'ellipse', ratio: 2, size: 0.5, x: 0.4, y: 0.4, opacity: 0.25, color: '#114422' },
    {
      kind: 'image',
      id: 'b',
      assetId: 'e3e73579-0862-4f74-9335-04eec6519831',
      name: 'Logo',
      anchor: 'top-left',
      opacity: 1,
      size: 0.2,
      x: 0.5,
      y: 0.5,
    },
  ]
  const extras = await resolveExtras('full.mp4', design, { intro, outro }, mix, probe, (m) => m.track.path)
  const draft = editFromShort(input, 'landscape', short, prepareHandoff(clip, null, 100, source), extras)
  const doc = parseEdit(serializeEdit(draft))
  assert.equal(doc.items.length, 4)
  assert.equal(doc.media.length, 4)
  assert.ok(!serializeEdit(doc).includes('full.mp4'))
  const [main, first, last, song] = doc.items
  assert.equal(main.start, 1.5)
  assert.equal(first.kind, 'image')
  assert.equal(first.length, 2)
  assert.equal(first.props.fit, true)
  assert.ok(first.props.x < 0)
  assert.equal(last.start, 5)
  assert.equal(last.transition.kind, 'push')
  assert.equal(editDuration(doc), 7)
  assert.equal(trackWords(doc, main.track)[0].start, 2.5)
  assert.deepEqual(
    main.design.map((l) => l.kind),
    ['text', 'shape', 'image'],
  )
  assert.equal(main.design[2].anchor, 'top-left')
  assert.equal(new Set(main.design.map((l) => l.id)).size, 3)
  assert.equal(frameLayers(doc, 1.75)[1].progress, 0.5)
  assert.equal(frameLayers(doc, 5.25)[1].progress, 0.5)
  assert.equal(frameLayers(doc, 5.25)[0].outgoing, 0.5)
  assert.notEqual(song.track, main.track)
  assert.equal(song.start, main.start)
  assert.equal(song.length, 4)
  assert.equal(song.loop, true)
  const sound = compileMix(doc).find((s) => s.id === song.id)
  assert.equal(sound.repeats, 2)
  assert.equal(sound.sourceStart, 1.5)
  assert.equal(sound.gain, 0.25)
  assert.equal(sound.fadeOut, 0.8)
  const split = parseEdit(serializeEdit(splitAt(doc, song.id, 4.5)))
  assert.equal(split.items.filter((i) => i.kind === 'audio').length, 2)
  assert.equal(split.items.find((i) => i.kind === 'audio' && i.start === 4.5).sourceStart, 0.5)
})
test('reused assets stay independent on the timeline, missing assets fail before rendering', async () => {
  const extras = await resolveExtras('full.mp4', [], { intro, outro: { ...intro, duration: 3 } }, null, probe, () =>
    assert.fail(),
  )
  const doc = editFromShort(input, 'portrait', short, prepareHandoff(clip, null, 100, []), extras)
  assert.equal(doc.media.length, 2)
  assert.deepEqual(
    doc.items.map((i) => i.length),
    [4, 2, 3],
  )
  await assert.rejects(
    resolveExtras(
      'full.mp4',
      [],
      { intro },
      null,
      async () => {
        throw Error()
      },
      () => '',
    ),
    /Reconnect/,
  )
  await assert.rejects(
    resolveExtras('full.mp4', [], {}, mix, probe, async () => {
      throw Error()
    }),
    /music/,
  )
  await assert.rejects(
    resolveExtras(outro.path, [], { outro }, null, probe, () => ''),
    /separate/,
  )
})

test('a sped-up clip opens in Edits at its speed, with its words, extras and full footage', () => {
  const track = [cue(word('first', 30, 32), word('second', 32, 34))]
  const selection = prepareHandoff({ ...clip, rate: 2 }, null, 100, track)
  const doc = parseEdit(serializeEdit(editFromShort(input, 'landscape', short, selection)))
  assert.equal(doc.items[0].props.rate, 2)
  assert.equal(doc.items[0].length, 2)
  assert.equal(doc.media[0].duration, 4)
  assert.deepEqual(trackWords(doc, 't1'), [word('first', 0, 1), word('second', 1, 2)])
  const slow = parseEdit(serializeEdit(editFromShort(input, 'landscape', short, prepareHandoff({ ...clip, rate: 0.5 }, null, 100, track))))
  assert.equal(slow.items[0].length, 8)
  const normal = editFromShort(input, 'landscape', short, prepareHandoff(clip, null, 100, track))
  assert.equal('rate' in (normal.items[0].props ?? {}), false)
})

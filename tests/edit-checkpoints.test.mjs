import test from 'node:test'
import assert from 'node:assert/strict'
import { setProps, frameLayers, renderSpec } from '../src/edit-render.ts'
import { toggleEffect, parseEdit, serializeEdit, editDuration } from '../src/edit-doc.ts'
import { withTranslation } from '../src/edit-translation.ts'
import { editCapabilities, alwaysAvailable } from '../src/edit-capabilities.ts'

/** The plan's own checkpoints, as invariants a machine can keep watching. */

const media = (over = {}) => ({
  id: 'm1', kind: 'video', name: 'Lake', path: '/lake.mp4', duration: 60,
  width: 1920, height: 1080, transcript: [], ...over,
})
const doc = (over = {}) => ({
  version: 4, id: 'cp', name: 'Checkpoints', format: 'landscape',
  media: [media()], tracks: [{ id: 't1', name: 'Timeline' }], items: [],
  createdAt: 1, updatedAt: 1, ...over,
})
const clip = (id, start, length, sourceStart = 0, over = {}) =>
  ({ id, kind: 'clip', media: 'm1', track: 't1', start, length, sourceStart, effects: [], ...over })

test('Checkpoint 02B · one source used twice at different offsets keeps both offsets', () => {
  const edit = doc({ items: [clip('i1', 0, 4, 0), clip('i2', 4, 4, 30)] })
  const early = frameLayers(edit, 2)
  const late = frameLayers(edit, 6)
  assert.equal(early.length, 1)
  assert.equal(late.length, 1)
  assert.equal(early[0].item.id, 'i1')
  assert.equal(late[0].item.id, 'i2')
  // The same file, read from two places, is not collapsed into one.
  assert.equal(early[0].item.media, late[0].item.media)
  assert.notEqual(early[0].item.sourceStart, late[0].item.sourceStart)
})

test('Checkpoint 02B · an edit too short to make a frame is refused, not flattened', () => {
  assert.throws(() => renderSpec(doc({ items: [] })), /one frame and 24 hours/)
})

test('Checkpoint 03B · editing never rewrites the media it points at', () => {
  const before = doc({ items: [clip('i1', 0, 5)] })
  const frozen = JSON.stringify(before.media)
  const after = setProps(toggleEffect(before, 'i1', 'grain'), 'i1', { rate: 2 })
  assert.equal(JSON.stringify(after.media), frozen)
  assert.equal(after.media[0], before.media[0])
})

test('Checkpoint 05B · removing a translation leaves the source transcript whole', () => {
  const cues = [{ start: 0, end: 1, text: 'one' }, { start: 1, end: 2, text: 'two' }]
  const source = doc({ media: [media({ transcript: cues })] })
  const translated = withTranslation(source, 'm1', 'fr', [
    { start: 0, end: 1, text: 'un' }, { start: 1, end: 2, text: 'deux' },
  ])
  assert.equal(translated.media[0].translations.length, 1)
  const dropped = {
    ...translated,
    media: translated.media.map(m => ({ ...m, translations: undefined, language: undefined })),
  }
  assert.deepEqual(dropped.media[0].transcript, cues)
  assert.equal(dropped.media[0].translations, undefined)
})

test('Checkpoint 07A · returning to the original speed restores the original length', () => {
  const before = doc({ items: [clip('i1', 0, 6)] })
  let edit = before
  for (const rate of [1.5, 0.75, 2, 1.25, 1]) edit = setProps(edit, 'i1', { rate })
  const item = edit.items[0]
  assert.equal(item.props.rate, 1)
  assert.ok(Math.abs(item.length - 6) < 1e-9, `length drifted to ${item.length}`)
  assert.ok(Math.abs(editDuration(edit) - editDuration(before)) < 1e-9)
})

test('Checkpoint 08A · effects can be added, removed and added back in order', () => {
  let edit = doc({ items: [clip('i1', 0, 5)] })
  edit = toggleEffect(edit, 'i1', 'grain')
  edit = toggleEffect(edit, 'i1', 'vignette')
  assert.deepEqual([...edit.items[0].effects], ['grain', 'vignette'])
  edit = toggleEffect(edit, 'i1', 'grain')
  assert.deepEqual([...edit.items[0].effects], ['vignette'])
  edit = toggleEffect(edit, 'i1', 'grain')
  // Added back, it goes to the end rather than to where it was.
  assert.deepEqual([...edit.items[0].effects], ['vignette', 'grain'])
})

test('Checkpoint 08B · comparing with the original never reaches what is rendered', () => {
  const edit = doc({ items: [clip('i1', 0, 5)] })
  const spec = renderSpec(edit)
  const text = JSON.stringify(spec)
  assert.doesNotMatch(text, /compare|divider|original/i)
  // Comparing is a view of the edit, so it leaves no trace in the saved document.
  assert.doesNotMatch(serializeEdit(edit), /compare|divider/i)
})

test('Checkpoint 10B · every layer a draft leaves behind can still be edited', () => {
  const draft = doc({
    items: [clip('i1', 0, 4), { id: 'i2', kind: 'text', track: 't1', start: 1, length: 2, text: 'DOLOMITES' }],
  })
  const reopened = parseEdit(serializeEdit(draft))
  assert.equal(reopened.items.length, 2)
  // Each one answers to an ordinary edit afterwards.
  const moved = setProps(reopened, 'i1', { rate: 2 })
  assert.equal(moved.items[0].props.rate, 2)
  assert.equal(toggleEffect(reopened, 'i1', 'grain').items[0].effects.length, 1)
})

test('Checkpoint 12A · a withdrawn capability still leaves manual editing', () => {
  const able = editCapabilities(
    { editSwitches: { assistant: false, styles: false, renderer: false } },
    { desktop: true },
  )
  for (const name of ['assistant', 'styles', 'renderer']) {
    assert.equal(able[name].on, false)
    assert.ok(able[name].why, `${name} should say why it is off`)
  }
  for (const action of ['open', 'edit', 'undo', 'save']) assert.ok(alwaysAvailable.includes(action))
})

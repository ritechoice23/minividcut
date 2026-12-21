import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, editDuration } from '../src/edit-doc.ts'
import { scenes } from '../src/edit-director.ts'
import { shotCommand } from '../src/edit-shotops.ts'

function fixture() {
  let d = newEdit({ id: 'trip', name: 'Alpine', now: 1 })
  for (const name of ['Ridge', 'Lake', 'Boat']) {
    const m = addMedia(d, { kind: 'image', name, path: name + '.jpg', width: 640, height: 480, duration: 1 })
    d = placeMedia(m.doc, m.id, { track: 't1', start: editDuration(d) }).doc
  }
  return d
}
const names = (d) => scenes(d).map((s) => s.id)

test('delete and move work on a numbered scene', () => {
  const d = fixture()
  const ids = names(d)
  const deleted = shotCommand(d, 'Delete scene 2', 0)
  assert.equal(scenes(deleted.draft).length, 2)
  assert.ok(!names(deleted.draft).includes(ids[1]))
  const moved = shotCommand(d, 'move scene 3 to the start', 0)
  assert.equal(names(moved.draft)[0], ids[2])
  assert.equal(scenes(moved.draft)[0].start, 0)
  const toEnd = shotCommand(d, 'please move scene 1 to the end.', 0)
  assert.equal(names(toEnd.draft).at(-1), ids[0])
})

test('split and trim use times inside the shot and say so when they cannot', () => {
  const d = fixture()
  const first = scenes(d)[0]
  const split = shotCommand(d, 'split scene 1 at ' + (first.length / 2) + ' seconds', 0)
  assert.equal(scenes(split.draft).length, 4)
  assert.throws(() => shotCommand(d, 'split scene 1 at 99 seconds', 0), /does not cross/)
  const trimmed = shotCommand(d, 'trim the end of scene 1 by ' + first.length / 4 + ' seconds', 0)
  assert.ok(scenes(trimmed.draft)[0].length < first.length)
  assert.throws(() => shotCommand(d, 'trim the end of scene 1 by 500 seconds', 0), /Trim less/)
})

test('speed, tracks and unknown scenes', () => {
  const d = fixture()
  assert.equal(shotCommand(d, 'speed up scene 2', 0).draft.items.find((i) => i.id === scenes(d)[1].id).props.rate, 2)
  assert.throws(() => shotCommand(d, 'speed up scene 2 to 9x', 0), /0.5x to 2x/)
  assert.throws(() => shotCommand(d, 'delete scene 9', 0), /no scene 9/)
  const muted = shotCommand(d, 'mute track 1', 0)
  assert.equal(muted.draft.tracks[0].muted, true)
  assert.throws(() => shotCommand(muted.draft, 'mute track 1', 0), /already/)
  assert.throws(() => shotCommand(d, 'hide track 5', 0), /no track 5/)
})

test('a selected shot answers to "this", and other text is left alone', () => {
  const d = fixture()
  const second = scenes(d)[1]
  assert.equal(scenes(shotCommand(d, 'delete this shot', 0, second.id).draft).length, 2)
  assert.equal(shotCommand(d, 'Three 30-second cuts', 0), null)
  assert.equal(shotCommand(d, 'make it faster', 0), null)
})

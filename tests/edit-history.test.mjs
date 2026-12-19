// E06 — one undo stack per edit, a drag that undoes as one step, and a result
// computed against an edit the person has left.
import test from 'node:test'
import assert from 'node:assert/strict'
import { closeRun, commitStep, emptyHistory, MAX_HISTORY, stepBack, stepForward } from '../src/edit-history.ts'
import { addMedia, newEdit, placeMedia } from '../src/edit-doc.ts'

function sample(id = 'e1') {
  const raw = newEdit({ name: 'Interview', id, now: 0 })
  const added = addMedia(raw, { kind: 'video', name: 'talk.mp4', path: '/talk.mp4', duration: 60, width: 1920, height: 1080 })
  return placeMedia(added.doc, added.id, { start: 0, track: 't1' }).doc
}
const moved = (doc, start) => ({ ...doc, items: doc.items.map((item, i) => (i ? item : { ...item, start })) })
const startOf = doc => doc.items[0].start

test('thirty pointer moves in one drag undo as a single step, and redo puts them back', () => {
  const first = sample()
  let history = emptyHistory()
  let doc = first
  for (let n = 1; n <= 30; n++) {
    const step = commitStep(history, doc, moved(doc, n), 'drag-i1')
    assert.ok(step && !('refused' in step), `move ${n} was refused`)
    history = step.history
    doc = step.doc
  }
  assert.equal(startOf(doc), 30)
  assert.equal(history.past.length, 1)

  const back = stepBack(history, doc)
  assert.equal(startOf(back.doc), 0)
  const forward = stepForward(back.history, back.doc)
  assert.equal(startOf(forward.doc), 30)
  assert.equal(stepForward(forward.history, forward.doc), null)
})

test('letting go of the pointer ends the run, so the next drag is its own step', () => {
  const first = sample()
  let step = commitStep(emptyHistory(), first, moved(first, 5), 'drag-i1')
  let { history, doc } = step
  history = closeRun(history)
  step = commitStep(history, doc, moved(doc, 9), 'drag-i1')
  assert.equal(step.history.past.length, 2)
  assert.equal(startOf(stepBack(step.history, step.doc).doc), 5)
})

test('a change computed against another edit is stale and is never applied', () => {
  const mine = sample('e1')
  const theirs = sample('e2')
  assert.deepEqual(commitStep(emptyHistory(), mine, theirs), { refused: 'stale' })
  assert.equal(commitStep(emptyHistory(), mine, mine), null)
})

test('overlapping items and locked tracks are refused with a reason, leaving history alone', () => {
  const doc = sample()
  const clip = doc.items[0]
  const overlapping = { ...doc, items: [clip, { ...clip, id: 'i2', start: clip.start + 1 }] }
  assert.deepEqual(commitStep(emptyHistory(), doc, overlapping), { refused: 'overlap' })

  const locked = { ...doc, tracks: doc.tracks.map(track => (track.id === 't1' ? { ...track, locked: true } : track)) }
  assert.deepEqual(commitStep(emptyHistory(), locked, moved(locked, 4)), { refused: 'locked' })
})

test('the stack stops growing at its limit and keeps the newest steps', () => {
  let doc = sample()
  let history = emptyHistory()
  for (let n = 1; n <= MAX_HISTORY + 20; n++) {
    const step = commitStep(history, doc, moved(doc, n))
    history = step.history
    doc = step.doc
  }
  assert.equal(history.past.length, MAX_HISTORY)
  assert.equal(startOf(history.past[history.past.length - 1]), MAX_HISTORY + 19)
})

test('undoing then making a change drops the redo branch', () => {
  const first = sample()
  const one = commitStep(emptyHistory(), first, moved(first, 3))
  const back = stepBack(one.history, one.doc)
  assert.equal(back.history.future.length, 1)
  const other = commitStep(back.history, back.doc, moved(back.doc, 7))
  assert.equal(other.history.future.length, 0)
  assert.equal(stepForward(other.history, other.doc), null)
})

test('a change that changes nothing makes no undo step', async () => {
  const { sameContent } = await import('../src/edit-history.ts')
  const doc = { id: 'e1', name: 'x', updatedAt: 1, items: [{ id: 'i1', start: 0 }], tracks: [] }
  const same = { ...doc, updatedAt: 2, items: [{ id: 'i1', start: 0 }] }
  assert.equal(sameContent(doc, same), true)
  assert.equal(commitStep(emptyHistory(), doc, same), null)
  assert.equal(sameContent(doc, { ...doc, items: [{ id: 'i1', start: 1 }] }), false)
})

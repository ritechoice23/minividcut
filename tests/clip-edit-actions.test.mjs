import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const { clipDocument, documentSetters, emptyDocument } = await import('../src/clips/document-store.ts')
const { initialUi, setNotice, ui } = await import('../src/clips/ui-store.ts')
const { captionEditAt, designTextEdit, recordEdit, recordRapidEdit, redoEdit, undoEdit } =
  await import('../src/clips/edit-actions.ts')

beforeEach(() => {
  clipDocument.setState({ ...emptyDocument(), past: [], future: [] }, true)
  ui.setState(initialUi(), true)
  captionEditAt.current = -1e9
  designTextEdit.current = null
})
const clips = () => clipDocument.getState().clips
const status = () => ui.getState().editStatus
const clip = id => ({ id, start: 0, end: 1 })

test('an edit can be undone and redone, each saying what happened', () => {
  recordEdit()
  documentSetters.setClips([clip(1)])
  assert.equal(status(), 'Edit applied.')
  setNotice('Something earlier')
  undoEdit()
  assert.deepEqual(clips(), [])
  assert.equal(status(), 'Undone.')
  assert.equal(ui.getState().notice, '')
  redoEdit()
  assert.deepEqual(clips(), [clip(1)])
  assert.equal(status(), 'Redone.')
})

test('undo with nothing to undo leaves the status and notice alone', () => {
  setNotice('Keep me')
  undoEdit()
  assert.equal(ui.getState().notice, 'Keep me')
  assert.equal(status(), '')
})

test('a run of caption typing makes one undo step', () => {
  recordRapidEdit()
  documentSetters.setClips([clip(1)])
  recordRapidEdit()
  documentSetters.setClips([clip(1), clip(2)])
  undoEdit()
  assert.deepEqual(clips(), [])
  assert.equal(clipDocument.getState().past.length, 0)
})

test('typing after a pause starts a new undo step', () => {
  recordRapidEdit()
  documentSetters.setClips([clip(1)])
  captionEditAt.current -= 1000
  recordRapidEdit()
  documentSetters.setClips([clip(1), clip(2)])
  undoEdit()
  assert.deepEqual(clips(), [clip(1)])
})

test('a new edit ends a run of design typing', () => {
  designTextEdit.current = { id: 'title', at: 0 }
  recordEdit()
  assert.equal(designTextEdit.current, null)
})

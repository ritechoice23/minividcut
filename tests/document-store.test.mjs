import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import {
  clearHistory, clipDocument, documentSetters, emptyDocument, HISTORY_LIMIT, mapHistory, openDocument, openedDocument, recordStep, redoStep, undoStep,
} from '../src/clips/document-store.ts'

const reset = () => clipDocument.setState({ ...emptyDocument(), past: [], future: [] })
const get = () => clipDocument.getState()
beforeEach(reset)

const track = id => ({ track: { kind: 'library', id }, volume: 20 })
const clip = (id, start, end) => ({ id, start, end })

// Every field undo is meant to put back, each with a value before and after an edit.
const FIELDS = {
  range: [{ start: 0, end: 10 }, { start: 2, end: 8 }],
  clips: [[clip(1, 0, 5)], [clip(1, 0, 5), clip(2, 6, 9)]],
  sections: [[], [{ start: 1, end: 2 }]],
  keptRanges: [[{ start: 0, end: 10 }], [{ start: 0, end: 4 }, { start: 6, end: 10 }]],
  draftCaptions: [{}, { range: { cues: [{ start: 0, end: 1, text: 'Hi' }] } }],
  draftDesign: [[], [{ id: 'a', kind: 'text', text: 'A' }]],
  sharedDesign: [[], [{ id: 'b', kind: 'shape' }]],
  marks: [[], [{ id: 'm', at: 3 }]],
  projectMusic: [null, track('winter')],
  projectBookends: [{}, { intro: { path: 'C:/intro.mp4' } }],
  selectedDesignId: [null, 'a'],
  selectedId: [null, 1],
  reviewIndex: [null, 0],
  reviewClipId: [null, 1],
}

for (const [key, [before, after]] of Object.entries(FIELDS)) {
  test(`undo and redo restore ${key}`, () => {
    clipDocument.setState({ [key]: before })
    recordStep()
    clipDocument.setState({ [key]: after })
    assert.ok(undoStep())
    assert.deepEqual(get()[key], before)
    assert.ok(redoStep())
    assert.deepEqual(get()[key], after)
  })
}

test('the picture position is only undone for edits that recorded it', () => {
  const moved = { landscape: { x: 10, y: 50 }, portrait: { x: 50, y: 50 } }
  recordStep()
  documentSetters.setPositions(moved)
  documentSetters.setClips([clip(1, 0, 1)])
  undoStep()
  assert.deepEqual(get().positions, moved)
  assert.deepEqual(get().clips, [])

  reset()
  recordStep(true)
  documentSetters.setPositions(moved)
  documentSetters.setFraming('fit')
  undoStep()
  assert.deepEqual(get().positions, emptyDocument().positions)
  assert.equal(get().framing, 'fill')
  redoStep()
  assert.deepEqual(get().positions, moved)
  assert.equal(get().framing, 'fit')
})

test('undo keeps the volume of the same track but puts an earlier track back', () => {
  documentSetters.setProjectMusic(track('winter'))
  recordStep()
  documentSetters.setProjectMusic({ ...track('winter'), volume: 80 })
  undoStep()
  assert.equal(get().projectMusic.volume, 80)

  recordStep()
  documentSetters.setProjectMusic(track('summer'))
  undoStep()
  assert.equal(get().projectMusic.track.id, 'winter')
})

test('a new edit clears redo, and nothing happens with no history', () => {
  assert.equal(undoStep(), false)
  assert.equal(redoStep(), false)
  recordStep()
  documentSetters.setSections([{ start: 0, end: 1 }])
  undoStep()
  recordStep()
  assert.equal(get().future.length, 0)
  assert.equal(redoStep(), false)
})

test(`history keeps the last ${HISTORY_LIMIT} steps`, () => {
  for (let index = 0; index < HISTORY_LIMIT + 5; index++) {
    documentSetters.setSelectedId(index)
    recordStep()
  }
  assert.equal(get().past.length, HISTORY_LIMIT)
  assert.equal(get().past[0].selectedId, 5)
})

test('setters take a value or an update function, like React state', () => {
  documentSetters.setClips([clip(1, 0, 1)])
  documentSetters.setClips(items => [...items, clip(2, 1, 2)])
  assert.deepEqual(get().clips.map(item => item.id), [1, 2])
  const before = get()
  documentSetters.setSelectedId(null)
  assert.equal(get(), before, 'setting the same value does not notify')
})

test('history can be rewritten and cleared', () => {
  recordStep()
  documentSetters.setRange({ start: 0, end: 5 })
  recordStep()
  mapHistory(step => ({ ...step, range: { start: 0, end: 99 } }))
  assert.ok(get().past.every(step => step.range.end === 99))
  clearHistory()
  assert.equal(get().past.length, 0)
  assert.equal(get().future.length, 0)
})

test('a project opens from its draft, with selection cleared', () => {
  const draft = {
    range: { start: 1, end: 9 }, clips: [clip(4, 1, 3)], sections: [{ start: 1, end: 2 }], keptRanges: [{ start: 0, end: 9 }],
    captions: { range: { cues: [] } }, design: [{ id: 'd', kind: 'text', text: 'Hi', x: 50, y: 50 }], marks: [{ id: 'm', at: 2 }],
    music: track('winter'), bookends: { intro: { path: 'C:/i.mp4' } }, reviewClipId: 4, framing: 'fit',
    positions: { landscape: { x: 10, y: 50 }, portrait: { x: 50, y: 50 } },
  }
  const opened = openedDocument(10, draft, draft.clips, 'fill')
  assert.deepEqual(opened.range, draft.range)
  assert.equal(opened.clips, draft.clips)
  assert.equal(opened.reviewClipId, 4)
  assert.equal(opened.framing, 'fit')
  assert.deepEqual(opened.positions, draft.positions)
  assert.equal(opened.draftDesign.length, 1)
  assert.equal(opened.selectedId, null)
  assert.equal(opened.reviewIndex, null)
  assert.equal(opened.selectedDesignId, null)
})

test('a new video opens over its whole length and keeps the chosen frame setting', () => {
  const opened = openedDocument(42, undefined, [], 'fit')
  assert.deepEqual(opened.range, { start: 0, end: 42 })
  assert.deepEqual(opened.keptRanges, [{ start: 0, end: 42 }])
  assert.equal(opened.framing, 'fit')
  assert.deepEqual(opened.positions, emptyDocument().positions)
  assert.equal(opened.projectMusic, null)
})

test('opening a project starts a new undo history', () => {
  recordStep()
  documentSetters.setSelectedId(3)
  openDocument(openedDocument(5, undefined, [], 'fill'))
  assert.equal(get().past.length, 0)
  assert.equal(get().selectedId, null)
})

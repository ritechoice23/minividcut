import assert from 'node:assert/strict'
import test from 'node:test'
import { editorStep, splitOutcome } from '../src/editor-guidance.ts'

const empty = { hasSource: false, readyToSplit: false, canExportEdits: false, canTighten: false }

test('the suggested action follows the editor state and permits manual edits', () => {
  assert.equal(editorStep(empty), 'import')
  assert.equal(editorStep({ ...empty, hasSource: true }), 'transcribe')
  assert.equal(editorStep({ ...empty, hasSource: true, readyToSplit: true }), 'split')
  assert.equal(editorStep({ ...empty, hasSource: true, canExportEdits: true }), 'export')
  assert.equal(editorStep({ ...empty, hasSource: true, canExportEdits: true, canTighten: true }), 'tighten')
})

test('the split explanation describes the operation chosen by the user', () => {
  assert.match(splitOutcome('mark', false), /marks sections/)
  assert.match(splitOutcome('add', true), /replaces the selected clip/)
  assert.match(splitOutcome('add', false), /adds separate clips/)
})

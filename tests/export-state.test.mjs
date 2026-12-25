import assert from 'node:assert/strict'
import test from 'node:test'
import { exportButton, renderingPercent } from '../src/export-state.ts'

test('the percentage never reads 100 while the file is still being finished', () => {
  assert.deepEqual(renderingPercent(0, 202), { stage: 'rendering', percent: 0 })
  assert.deepEqual(renderingPercent(101, 202), { stage: 'rendering', percent: 50 })
  assert.deepEqual(renderingPercent(202, 202), { stage: 'rendering', percent: 99 })
  assert.deepEqual(renderingPercent(5, 0), { stage: 'rendering', percent: 0 })
})

test('the button says how an export or a post is going', () => {
  assert.deepEqual(exportButton(null), { label: 'Export', fill: null, busy: false })
  assert.deepEqual(exportButton({ stage: 'rendering', percent: 40 }), { label: 'Exporting 40%', fill: 40, busy: true })
  assert.deepEqual(exportButton({ stage: 'finishing' }), { label: 'Finishing…', fill: null, busy: true })
  assert.deepEqual(exportButton({ stage: 'canceling' }), { label: 'Canceling…', fill: null, busy: true })
  assert.deepEqual(exportButton(null, 62), { label: 'Posting 62%', fill: 62, busy: true })
  assert.equal(exportButton({ stage: 'rendering', percent: 40 }, 62).label, 'Exporting 40%')
})

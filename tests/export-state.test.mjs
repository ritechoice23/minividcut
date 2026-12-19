import assert from 'node:assert/strict'
import test from 'node:test'
import { exportButton, renderingPercent } from '../src/export-state.ts'

test('the percentage never reads 100 while the file is still being finished', () => {
  assert.deepEqual(renderingPercent(0, 202), { stage: 'rendering', percent: 0 })
  assert.deepEqual(renderingPercent(101, 202), { stage: 'rendering', percent: 50 })
  assert.deepEqual(renderingPercent(202, 202), { stage: 'rendering', percent: 99 })
  assert.deepEqual(renderingPercent(5, 0), { stage: 'rendering', percent: 0 })
})

test('each stage has its own label, and canceling is acknowledged at once', () => {
  assert.deepEqual(exportButton(null), { label: 'Export', fill: null, busy: false, disabled: false })
  assert.equal(exportButton({ stage: 'rendering', percent: 40 }).label, 'Cancel · 40%')
  assert.equal(exportButton({ stage: 'rendering', percent: 40 }).fill, 40)
  const finishing = exportButton({ stage: 'finishing' })
  assert.equal(finishing.label, 'Cancel · Finishing…')
  assert.equal(finishing.fill, null)
  assert.equal(finishing.disabled, false)
  const canceling = exportButton({ stage: 'canceling' })
  assert.equal(canceling.label, 'Canceling…')
  assert.equal(canceling.disabled, true)
})

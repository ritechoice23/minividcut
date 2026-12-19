import assert from 'node:assert/strict'
import test from 'node:test'
import { DRAG_DISTANCE, movedFar } from '../src/media-drag.ts'

test('a press only becomes a drag after the pointer has really moved', () => {
  assert.equal(movedFar({ x: 10, y: 10 }, { x: 12, y: 12 }), false)
  assert.equal(movedFar({ x: 10, y: 10 }, { x: 10 + DRAG_DISTANCE, y: 10 }), true)
  assert.equal(movedFar({ x: 0, y: 0 }, { x: 4, y: 5 }), true)
})

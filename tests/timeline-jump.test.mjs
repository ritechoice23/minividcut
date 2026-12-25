import assert from 'node:assert/strict'
import test from 'node:test'
import { FRAME, JUMP_KEYS, jumpTime, ownsJumpKeys } from '../src/timeline-jump.ts'
import { CLIP_ACTIONS } from '../src/clip-actions.ts'

const cuts = [0, 10, 10, 25], markers = [4, 18]
const go = (jump, now) => jumpTime(jump, now, 30, cuts, markers)

test('start and end go all the way', () => {
  assert.equal(go('go-start', 12), 0)
  assert.equal(go('go-end', 12), 30)
})

test('cuts are visited one at a time, and the edit itself starts and ends one', () => {
  assert.deepEqual([go('cut-forward', 0), go('cut-forward', 10), go('cut-forward', 25), go('cut-forward', 30)], [10, 25, 30, null])
  assert.deepEqual([go('cut-back', 30), go('cut-back', 25), go('cut-back', 10.001), go('cut-back', 0)], [25, 10, 0, null])
})

test('markers do nothing when there is none that way', () => {
  assert.deepEqual([go('marker-forward', 0), go('marker-forward', 4), go('marker-forward', 18)], [4, 18, null])
  assert.deepEqual([go('marker-back', 30), go('marker-back', 4)], [18, null])
})

test('frames stay inside the timeline', () => {
  assert.equal(go('frame-forward', 1), 1 + FRAME)
  assert.deepEqual([go('frame-back', 0), go('frame-forward', 30)], [0, 30])
})

test('Clips and Edits use the same keys', () => {
  for (const [key, jump] of Object.entries(JUMP_KEYS)) assert.deepEqual(CLIP_ACTIONS.find(action => action.id === jump)?.keys, [key])
})

test('a menu or a text box keeps its own Home and End', () => {
  assert.equal(ownsJumpKeys({ closest: () => ({}) }), true)
  assert.equal(ownsJumpKeys({ closest: () => null }), false)
  assert.equal(ownsJumpKeys(null), false)
})

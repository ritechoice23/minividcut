import assert from 'node:assert/strict'
import test from 'node:test'
import { frameTravel, panPosition, positionOnFace } from '../src/framing.ts'

test('dragging an oversize Fill image reveals the opposite edge', () => {
  const travel = frameTravel(160, 90, 160 / 90, 'fill')
  assert.deepEqual(travel, { x: 0, y: 0 })
  const portrait = frameTravel(90, 160, 160 / 90, 'fill')
  assert.ok(portrait.x < 0)
  assert.equal(portrait.y, 0)
  assert.deepEqual(panPosition({ x: 50, y: 50 }, portrait, -portrait.x / 2, 50), { x: 0, y: 50 })
  assert.equal(panPosition({ x: 50, y: 50 }, portrait, -1000, 0).x, 100)
})

test('Fit moves the picture through the available space without cropping', () => {
  const portrait = frameTravel(90, 160, 16 / 9, 'fit')
  assert.equal(portrait.x, 0)
  assert.ok(portrait.y > 0)
  assert.deepEqual(panPosition({ x: 50, y: 50 }, portrait, 50, portrait.y / 2), { x: 50, y: 100 })
})

test('a wide picture is cropped to put the speaker in the middle of a tall frame', () => {
  const wide = 16 / 9
  const tall = 9 / 16
  // A face 78.5% of the way across needs the crop pushed far to the right.
  const right = positionOnFace({ x: 0.785, y: 0.46 }, tall, wide, 'fill', { x: 50, y: 50 })
  assert.deepEqual(right, { x: 92, y: 50 }, 'nothing to move up and down, so that stays')
  assert.equal(positionOnFace({ x: 0.5, y: 0.5 }, tall, wide, 'fill', { x: 10, y: 50 }).x, 50)
  assert.equal(positionOnFace({ x: 0.1, y: 0.5 }, tall, wide, 'fill', { x: 50, y: 50 }).x, 0, 'a face at the edge cannot be centred, so the crop stops at the edge')
  assert.equal(positionOnFace({ x: 0.95, y: 0.5 }, tall, wide, 'fill', { x: 50, y: 50 }).x, 100)
})

test('the crop really lands the face in the middle', () => {
  const tall = 9 / 16
  const wide = 16 / 9
  const { x } = positionOnFace({ x: 0.7, y: 0.5 }, tall, wide, 'fill', { x: 50, y: 50 })
  const media = wide // at the frame's height of 1
  const left = (media - tall) * x / 100 // how far the crop starts into the picture, as the exporter does it
  assert.ok(Math.abs((0.7 * media - left) - tall / 2) < 0.01)
})

test('a tall picture in a wide frame moves up and down instead', () => {
  const result = positionOnFace({ x: 0.5, y: 0.3 }, 16 / 9, 9 / 16, 'fill', { x: 50, y: 50 })
  assert.equal(result.x, 50)
  assert.ok(result.y < 50, `${result.y}`)
})

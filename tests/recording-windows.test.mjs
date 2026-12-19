import assert from 'node:assert/strict'
import test from 'node:test'
import * as layout from '../src/recording/layout.ts'
import { follow, includeWindows, isChosenWindow } from '../src/recording/windows.ts'

const screens = new Set(['editor', 'browser', 'terminal'])
const isScreen = id => screens.has(id)

test('windows ticked together arrive first ticked in the main place, as main plus small', () => {
  const withCamera = layout.include(layout.emptyArrangement(), 'camera', false, isScreen)
  const scene = includeWindows(withCamera, ['editor', 'browser', 'terminal'], false, isScreen)
  assert.deepEqual(scene.order, ['editor', 'browser', 'terminal', 'camera'])
  assert.equal(scene.preset, 'spotlight')
  const tiles = layout.arrange(scene, false, isScreen)
  assert.equal(tiles[0].source, 'editor')
  assert.ok(tiles.every(tile => !tile.circle), 'no window is drawn in a circle')
  // A layout the person already chose is left alone.
  const grid = includeWindows({ ...layout.emptyArrangement(), preset: 'grid' }, ['editor', 'browser'], false, isScreen)
  assert.equal(grid.preset, 'grid')
})

test('the focused window takes the main place and an unknown one changes nothing', () => {
  const scene = includeWindows(layout.emptyArrangement(), ['editor', 'browser', 'terminal'], false, isScreen)
  const moved = follow(scene, 'terminal')
  assert.deepEqual(moved.order, ['terminal', 'editor', 'browser'])
  assert.equal(follow(moved, 'terminal'), moved, 'already in front')
  assert.equal(follow(moved, 'notes'), moved, 'a window that was not ticked is never drawn or promoted')
})

test('a hand-made layout keeps its places when focus moves', () => {
  const big = { x: 0, y: 0, w: .7, h: 1 }
  const small = { x: .72, y: 0, w: .28, h: .5 }
  const tile = (source, rect) => ({ source, rect, crop: layout.FULL, zoom: 1, panX: .5, panY: .5, fit: true, mirror: false, circle: false, border: false })
  const scene = { ...layout.emptyArrangement(), order: ['editor', 'browser'], manual: [tile('editor', big), tile('browser', small)] }
  const moved = follow(scene, 'browser')
  assert.deepEqual(moved.manual.find(item => item.source === 'browser').rect, big)
  assert.deepEqual(moved.manual.find(item => item.source === 'editor').rect, small)
  assert.equal(follow(moved, 'browser'), moved)
})

test('only windows picked in Windows mode follow focus', () => {
  assert.ok(isChosenWindow({ kind: 'window', deviceId: 'window:42' }))
  assert.ok(!isChosenWindow({ kind: 'window', deviceId: '' }), 'shared through the system picker')
  assert.ok(!isChosenWindow({ kind: 'display', deviceId: '' }))
  assert.ok(!isChosenWindow(undefined))
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { dropLabel, inNameOrder } from '../src/edits/file-drop.ts'
import { pagePoint } from '../src/window-fit.ts'

const doc = { tracks: [{ id: 't1' }, { id: 't2', locked: true }], items: [{}] }

test('several files land in name order, counting numbers as numbers', () => {
  assert.deepEqual(inNameOrder(['C:/a/clip 10.mp4', 'C:/a/Clip 2.mp4', 'C:/a/clip 1.mp4']), ['C:/a/clip 1.mp4', 'C:/a/Clip 2.mp4', 'C:/a/clip 10.mp4'])
})

test('the label says what letting go would do', () => {
  const two = ['a.mp4', 'b.png', 'notes.txt']
  assert.equal(dropLabel(two, doc, { track: 't1', start: 65 }), 'Drop to place 2 files at 1:05')
  assert.equal(dropLabel(['a.mp3'], doc, null), 'Drop to add this file to Media')
  assert.equal(dropLabel(['a.mp4'], { ...doc, items: [] }, null), 'Drop to add this file to the edit')
  assert.equal(dropLabel(['a.mp4'], null, null), 'Drop to start an edit with this file')
  assert.equal(dropLabel(['a.mp4'], doc, { track: 't2', start: 0 }), 'This track is locked')
  assert.match(dropLabel(['notes.txt'], doc, null), /videos, sounds and pictures/)
})

test('a dragged file is found on the page at any screen scale and app zoom', () => {
  assert.deepEqual(pagePoint({ x: 300, y: 150 }, true, 1.5, .8), { x: 200, y: 100 })
  assert.deepEqual(pagePoint({ x: 80, y: 40 }, false, 2, .8), { x: 100, y: 50 })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { stampLines, drawSticker } from '../src/edit-stickers.ts'
import { stickers } from '../src/edit-properties.ts'

// A context that accepts every drawing call and remembers the text it was asked to write.
function recorder() {
  const said = []
  const target = {
    said,
    fillText: (text) => said.push(text),
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
  }
  return new Proxy(target, {
    get: (t, k) => (k in t ? t[k] : () => {}),
    set: () => true,
  })
}

test('a stamp keeps its original wording until the person writes their own', () => {
  assert.deepEqual(stampLines('Alpine stamp'), ['DOLOMITES', 'ITALIA'])
  assert.deepEqual(stampLines('Lisbon\nPortugal'), ['LISBON', 'PORTUGAL'])
  assert.deepEqual(stampLines('Only above'), ['ONLY ABOVE', ''])
})
test('every named sticker is drawn from shapes, and unknown names are left to the caller', () => {
  for (const name of stickers) assert.equal(drawSticker(recorder(), name, 40, name), true, name)
  assert.equal(drawSticker(recorder(), 'Badge', 40, 'x'), false)
  const ctx = recorder()
  drawSticker(ctx, 'Alpine stamp', 40, 'Rome\nItaly')
  assert.deepEqual(ctx.said, ['ROME', 'ITALY'])
})

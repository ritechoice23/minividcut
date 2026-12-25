import assert from 'node:assert/strict'
import test from 'node:test'
import { runAction } from '../src/edit-actions.ts'
import { addMedia, findItem, newEdit, parseEdit, placeMedia, serializeEdit } from '../src/edit-doc.ts'
import { findElements, ELEMENTS } from '../src/edit-find-elements.ts'
import { GRAPHICS } from '../src/edit-graphics.ts'
import { itemTabs, resetTab } from '../src/edit-workspace.ts'

function clip() {
  const made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 60, width: 1920, height: 1080 })
  return placeMedia(made.doc, made.id, { track: 't1', start: 0 }).doc
}
const run = (doc, id, args) => runAction(id, { doc, time: 3, selection: [] }, args).doc
const last = doc => doc.items.at(-1)

test('one search finds graphics, backgrounds and shapes by everyday words', () => {
  const names = query => findElements(query).map(entry => entry.name)
  assert.ok(['Christmas tree', 'Bell', 'Gift', 'Santa', 'Snowy night', 'Red paper'].every(name => names('christmas').includes(name)))
  assert.deepEqual(names('christmas backgrounds'), ['Snowy night', 'Red paper'])
  assert.deepEqual(names('buttons'), ['Subscribe', 'Like'])
  assert.ok(names('sticker').includes('Camera') && names('emoji').includes('Bell'))
  assert.ok(findElements('star').some(entry => entry.tab === 'Shapes'))
  assert.deepEqual(names('zebra'), [])
  assert.equal(new Set(ELEMENTS.map(entry => entry.tab + entry.name)).size, ELEMENTS.length)
})

test('a graphic is added, colored part by part, and put back', () => {
  let doc = run(clip(), 'add-element', { element: 'Christmas tree', colors: 'Tree gold, Star #ffffff', x: 30 })
  assert.deepEqual(last(doc).props, { sticker: 'Christmas tree', size: 56, x: 30, parts: { Tree: '#f0b93a', Star: '#ffffff' } })
  assert.equal(last(doc).start, 3)
  assert.deepEqual(parseEdit(serializeEdit(doc)), doc)
  const id = last(doc).id
  doc = run(doc, 'color-element', { item: id, colors: 'baubles: blue' })
  assert.deepEqual(findItem(doc, id).props.parts, { Tree: '#f0b93a', Star: '#ffffff', Baubles: '#4d8dff' })
  assert.equal(findItem(run(doc, 'color-element', { item: id, colors: 'original' }), id).props.parts, undefined)
  assert.equal(findItem(resetTab(doc, id, 'Parts'), id).props.parts, undefined)
  assert.throws(() => run(doc, 'color-element', { item: id, colors: 'Nose red' }), /Tree, Star, Baubles, Trunk/)
  assert.throws(() => run(clip(), 'add-element', { element: 'Camera', colors: 'Lens red' }), /cannot be changed/)
  assert.deepEqual(itemTabs(findItem(doc, id)), ['Parts', 'Layout', 'Motion', 'Timing'])
})

test('a background lasts the whole edit and has nothing to place', () => {
  const doc = run(clip(), 'add-element', { element: 'Snowy night' })
  assert.equal(last(doc).start, 0); assert.equal(last(doc).length, 60)
  assert.deepEqual(itemTabs(last(doc)), ['Parts', 'Timing'])
})

test('only a button takes words', () => {
  assert.equal(last(run(clip(), 'add-element', { element: 'Subscribe', text: 'Follow' })).text, 'Follow')
  assert.throws(() => run(clip(), 'add-element', { element: 'Bell', text: 'Ding' }), /no words/)
})

test('every part of a graphic is really drawn in its color', () => {
  globalThis.Path2D ??= class {}
  for (const graphic of GRAPHICS) {
    const used = new Set()
    const stops = { addColorStop: (_, color) => used.add(color) }
    const ctx = new Proxy({}, { get: (_, key) => key === 'createLinearGradient' ? () => stops : key === 'globalAlpha' ? 1 : () => {}, set: (_, key, value) => { if (key === 'fillStyle') used.add(value); return true } })
    const colors = Object.fromEntries(Object.keys(graphic.parts).map((part, at) => [part, `#0000${String(at + 10)}`]))
    graphic.draw(ctx, colors, { width: 960, height: 540, text: 'x' })
    for (const [part, color] of Object.entries(colors)) assert.ok(used.has(color), `${graphic.name}: ${part}`)
  }
})

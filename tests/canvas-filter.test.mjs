import assert from 'node:assert/strict'
import test from 'node:test'
import { filterPixels, filterSteps, reach } from '../src/canvas-filter.ts'
import { effectFilter } from '../src/edit-effect-canvas.ts'
import { EFFECTS } from '../src/edit-effects.ts'
import { filters } from '../src/edit-filters.ts'
import { LAYER_EFFECTS } from '../src/edit-doc.ts'
import { layerFilter } from '../src/edit-elements.ts'
import { colorFilter } from '../src/edit-properties.ts'

const colour = (filter, rgba) => {
  const data = new Uint8ClampedArray(rgba)
  filterPixels(data, 1, 1, filterSteps(filter))
  return [...data]
}

test('colours change the way the filter standard says', () => {
  assert.deepEqual(colour('invert(1)', [255, 0, 40, 255]), [0, 255, 215, 255])
  assert.deepEqual(colour('brightness(.5)', [200, 100, 50, 255]), [100, 50, 25, 255])
  assert.deepEqual(colour('brightness(50%)', [200, 100, 50, 255]), [100, 50, 25, 255])
  assert.deepEqual(colour('grayscale(1)', [255, 0, 0, 255]), [54, 54, 54, 255])
  assert.deepEqual(colour('contrast(2)', [128, 200, 10, 255]), [128, 255, 0, 255])
  assert.deepEqual(colour('hue-rotate(0deg) saturate(1) sepia(0)', [12, 130, 240, 90]), [12, 130, 240, 90])
  // Each step stays inside the range before the next one starts.
  assert.deepEqual(colour('brightness(4) brightness(.5)', [200, 0, 0, 255]), [128, 0, 0, 255])
  assert.deepEqual(colour('invert(1)', [0, 0, 0, 0]), [0, 0, 0, 0], 'nothing stays nothing')
})

test('a blur spreads a picture without losing any of it', () => {
  const size = 41
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 14; y < 27; y++) for (let x = 14; x < 27; x++) data.set([255, 255, 255, 255], (y * size + x) * 4)
  const solid = pixels => pixels.reduce((all, value, at) => at % 4 === 3 ? all + value : all, 0)
  const before = solid(data)
  filterPixels(data, size, size, filterSteps('blur(3px)'))
  assert.ok(Math.abs(solid(data) - before) / before < 0.01)
  const alpha = (x, y) => data[(y * size + x) * 4 + 3]
  assert.ok(alpha(20, 20) > 240 && alpha(14, 20) > 100 && alpha(14, 20) < 160 && alpha(3, 20) === 0)
  assert.equal(alpha(12, 20), alpha(28, 20), 'the same on both sides')
  assert.equal(data[(20 * size + 12) * 4], 255, 'the soft edge keeps its colour')
  assert.equal(reach(filterSteps('blur(3px) blur(2px) invert(1)')), 15)
})

test('filters that make no sense are refused, and none is no steps', () => {
  for (const wrong of ['blur(-2px)', 'blur(2em)', 'nothing(1)', 'invert(1) oops', 'brightness(-1)', 'constructor(1)']) assert.equal(filterSteps(wrong), undefined, wrong)
  assert.deepEqual(filterSteps('none'), [])
  assert.deepEqual(filterSteps(''), [])
})

test('every filter Edits uses can be drawn', () => {
  const used = [
    ...LAYER_EFFECTS.flatMap(({ kind }) => [0, 33, 100].map(amount => layerFilter(kind, amount, 1080))),
    ...EFFECTS.map(({ kind }) => effectFilter([kind], () => 0.7, 1.3, 1080)),
    ...Object.keys(filters).map(filter => colorFilter({ filter, warmth: -40, contrast: 12, saturation: -30, brightness: 8 })),
  ]
  for (const filter of used) assert.ok(filterSteps(filter), filter)
})

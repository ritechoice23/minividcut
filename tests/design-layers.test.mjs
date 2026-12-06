import assert from 'node:assert/strict'
import test from 'node:test'
import {
  copyDesignText, createDesignLayer, designBounds, designLayersFor, designPosition, designVisible, moveDesignLayer,
  normalizeDesignLayers, reorderDesignLayer, setDesignPosition,
} from '../src/design-layers.ts'

test('legacy text retains identity, visual properties, and order', () => {
  const texts = [
    { id: 'first', text: 'Title', x: 0.2, y: 0.8, size: 0.06, color: '#abcdef', font: 'Georgia' },
    { id: 'second', text: 'Subtitle', x: 0.6, y: 0.4, size: 0.04, color: '#ffffff', font: 'Arial' },
  ]
  assert.deepEqual(normalizeDesignLayers(undefined, texts), texts.map(text => ({ ...text, kind: 'text', opacity: 1 })))
  assert.deepEqual(normalizeDesignLayers(undefined, texts[0]), [{ ...texts[0], kind: 'text', opacity: 1 }])
  assert.deepEqual(normalizeDesignLayers([], texts), [])
})

test('one project layer is inherited by every clip and the range, under local layers', () => {
  const shared = createDesignLayer('shape')
  const title = createDesignLayer('text')
  const project = [shared]
  assert.deepEqual(designLayersFor(project, [title]), [shared, title])
  assert.deepEqual(designLayersFor(project, []), [shared])
  assert.deepEqual(designLayersFor([{ ...shared, opacity: 0.2 }], [title]).map(layer => layer.opacity), [0.2, 1])
})

test('reordering moves one layer one step and keeps the others in order', () => {
  const layers = [createDesignLayer('text'), createDesignLayer('shape'), createDesignLayer('shape')]
  assert.deepEqual(reorderDesignLayer(layers, layers[0].id, 1), [layers[1], layers[0], layers[2]])
  assert.equal(reorderDesignLayer(layers, layers[0].id, -1), layers)
})

test('copying text preserves its scope-independent appearance and skips equivalent copies', () => {
  const original = { ...createDesignLayer('text'), text: 'Brand', opacity: 0.4, color: '#AABBCC' }
  const different = setDesignPosition({ ...original, id: 'different' }, 'top-right')
  const layers = copyDesignText([different], original)
  assert.equal(layers.length, 2)
  assert.notEqual(layers[1].id, original.id)
  assert.deepEqual({ ...layers[1], id: original.id }, original)
  assert.equal(copyDesignText(layers, { ...original, color: '#aabbcc' }), layers)
  assert.equal(designVisible({ ...original, opacity: 0 }), false)
})

test('corner placement survives resizing and graphics retain aspect ratio in both formats', () => {
  const shape = setDesignPosition({ ...createDesignLayer('shape'), size: 0.95 }, 'top-right')
  for (const [width, height] of [[1080, 1920], [1920, 1080]]) {
    const bounds = designBounds(width, height, width * shape.size, width * shape.size / 4, shape)
    assert.ok(bounds.x >= 0 && bounds.y > 0)
    assert.ok(bounds.x + bounds.width < width)
    assert.ok(Math.abs(bounds.width / bounds.height - 4) < 0.00001)
  }
  assert.equal(designPosition(moveDesignLayer(shape, 0.33, 0.45)), 'custom')
})

test('imported layer references and numeric properties are normalized at draft restore', () => {
  const restored = normalizeDesignLayers([
    { kind: 'shape', id: 'shape', size: Infinity, opacity: 3, shape: 'unknown', color: 'invalid' },
    { kind: 'image', id: 'bad', assetId: '../outside' },
    { kind: 'image', id: 'good', assetId: '00000000-0000-4000-8000-000000000001', name: 'brand.png', opacity: -1 },
  ])
  assert.equal(restored.length, 2)
  assert.equal(restored[0].shape, 'rectangle')
  assert.equal(restored[0].color, '#151310')
  assert.ok(Number.isFinite(restored[0].size))
  assert.equal(restored[0].opacity, 1)
  assert.equal(restored[1].opacity, 0)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { clipColorCss, COLOR_LOOKS, colorSteps, readColor, withColor } from '../src/clip-color.ts'
import { parseDraft } from '../src/clip-draft.ts'
import { editFromShort, withClipColor } from '../src/edit-handoff.ts'
import { looks } from '../src/edit-workspace.ts'

const clip = { id: 1, start: 0, end: 10, title: 'x' }

test('Clips offers the same looks as Edits', () => assert.deepEqual(Object.keys(COLOR_LOOKS), looks))

test('no color is stored as no field and unusable values are dropped', () => {
  assert.deepEqual(withColor({ ...clip, color: { warmth: 20 } }, undefined), clip)
  assert.deepEqual(withColor(clip, { warmth: 0, intensity: 40 }), clip)
  assert.deepEqual(withColor(clip, { look: 'Noir', intensity: 100, contrast: 500 }).color, { look: 'Noir', contrast: 100 })
  for (const bad of [null, 'red', { look: 'toString' }, { warmth: NaN }, { warmth: '5' }]) assert.equal(readColor(bad), undefined)
})

test('a clip as filmed has no filter and no export steps', () => {
  assert.equal(clipColorCss(clip), undefined)
  assert.equal(clipColorCss(undefined), undefined)
  assert.deepEqual(colorSteps(clip), [])
})

test('look strength fades a look toward the original', () => {
  assert.equal(clipColorCss({ color: { look: 'Noir' } }), 'grayscale(1) contrast(1.25)')
  assert.equal(clipColorCss({ color: { look: 'Noir', intensity: 50 } }), 'grayscale(0.5) contrast(1.125)')
  assert.equal(clipColorCss({ color: { look: 'Noir', intensity: 0 } }), undefined)
  assert.equal(clipColorCss({ color: { look: 'Black & white', intensity: 50, contrast: 20 } }), 'contrast(1.2) grayscale(0.5)')
})

test('every look and slider end has export steps the exporter accepts, one for each preview function', () => {
  const colors = [...Object.keys(COLOR_LOOKS).map(look => ({ look })), ...['warmth', 'contrast', 'saturation', 'brightness'].flatMap(name => [{ [name]: -100 }, { [name]: 100 }])]
  for (const color of colors) {
    const steps = colorSteps({ color })
    assert.equal(steps.length, clipColorCss({ color }).split(') ').length, JSON.stringify(color))
    for (const step of steps) for (const value of step.matrix ?? [step.gain, step.offset]) assert.ok(Number.isFinite(value) && Math.abs(value) <= 2, JSON.stringify(color))
  }
})

test('mixes keep greys grey, except sepia', () => {
  for (const look of ['Nordic', 'Vivid', 'Deep sea', 'Airy']) for (const { matrix } of colorSteps({ color: { look } })) {
    if (!matrix) continue
    for (let row = 0; row < 3; row++) assert.ok(Math.abs(matrix[row * 3] + matrix[row * 3 + 1] + matrix[row * 3 + 2] - 1) < 1e-9, look)
  }
})

test('color survives saving and opening a project', () => {
  const draft = parseDraft(JSON.stringify({ version: 2, source: { path: 'a.mp4', duration: 60 }, clips: [{ ...clip, color: { look: 'Amber', warmth: 10 } }] }))
  assert.deepEqual(readColor(draft.clips[0].color), { look: 'Amber', warmth: 10 })
})

test('Open in Edits carries the look and the sliders onto the footage', () => {
  const doc = editFromShort({ id: 'e', name: 'x', now: 0 }, 'portrait', { path: 'short.mp4', duration: 10, width: 1080, height: 1920 }, { parts: [{ start: 0, end: 10 }], cues: [] })
  const [filter] = withClipColor(doc, { ...clip, color: { look: 'Amber', intensity: 60, warmth: 10 } }).items
  assert.deepEqual([filter.props.filter, filter.props.intensity, filter.props.warmth], ['Amber', 60, 10])
  assert.deepEqual(withClipColor(doc, { ...clip, color: { look: 'Black & white' } }).items[0].effects, ['black-white'])
  assert.equal(withClipColor(doc, clip), doc)
})

test('a look saved under its older spelling is still found', () => assert.deepEqual(readColor({ look: 'Colour pop' }), { look: 'Color pop' }))

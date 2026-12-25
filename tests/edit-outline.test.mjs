import assert from 'node:assert/strict'
import test from 'node:test'
import { runAction } from '../src/edit-actions.ts'
import { addMedia, findItem, newEdit, parseEdit, placeMedia, serializeEdit } from '../src/edit-doc.ts'
import { edgeCurve, missingParts, outlineFrame, outlineNeeds } from '../src/edit-outline.ts'
import { exportButton } from '../src/export-state.ts'
import { trimAt } from '../src/edit-precision.ts'

function clip() {
  const made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 60, width: 1920, height: 1080 })
  return placeMedia(made.doc, made.id, { track: 't1', start: 0 }).doc
}
const run = (doc, id, args) => runAction(id, { doc, time: 0, selection: [] }, args).doc

test('removing the background is kept with the edit and can be changed and taken back', () => {
  const doc = run(clip(), 'remove-background', { item: 'i1' })
  assert.deepEqual(findItem(doc, 'i1').props.behind, { with: 'below', edge: 0, soft: 50 })
  assert.deepEqual(parseEdit(serializeEdit(doc)), doc)
  const blue = run(doc, 'remove-background', { item: 'i1', with: '#0000FF', edge: 20 })
  assert.deepEqual(findItem(blue, 'i1').props.behind, { with: '#0000ff', edge: 20, soft: 50 })
  assert.equal(findItem(run(blue, 'remove-background', { item: 'i1', with: 'none' }), 'i1').props?.behind, undefined)
  assert.throws(() => run(clip(), 'remove-background', { item: 'i1', with: 'none' }), /not removed/)
  assert.throws(() => run(doc, 'remove-background', { item: 'i1', with: 'nowhere' }), /colour/)
  assert.throws(() => run(doc, 'remove-background', { item: 'i1', soft: 400 }), /0 to 100/)
  assert.equal(parseEdit(serializeEdit(doc).replace('"below"', '"url(x)"')), null)
})

test('only the seconds an edit uses need an outline', () => {
  const outline = { rate: 30, frames: 1800, width: 960, height: 540, per: 30, parts: [10, 11], model: 'M' }
  let doc = run(clip(), 'remove-background', { item: 'i1' })
  doc = trimAt(trimAt(doc, 'i1', 14, 'out'), 'i1', 10, 'in')
  const { spans } = outlineNeeds(doc).get('C:/a.mp4')
  assert.deepEqual(missingParts(outline, spans), [12, 13])
  assert.deepEqual(missingParts({ ...outline, parts: [10, 11, 12, 13] }, spans), [])
  const slow = run(doc, 'ramp-speed', { item: 'i1', from: 11, to: 12, rate: 0.5 })
  assert.deepEqual(missingParts(outline, outlineNeeds(slow).get('C:/a.mp4').spans), [12, 13], 'speed changes nothing about it')
  assert.equal(outlineNeeds(clip()).size, 0)
})

test('a moment finds the picture that is shown then', () => {
  const ntsc = { rate: 30000 / 1001, frames: 300 }
  for (let frame = 0; frame < 300; frame++) {
    assert.equal(outlineFrame(ntsc, frame * 1001 / 30000), frame)
    assert.equal(outlineFrame(ntsc, (frame + 0.9) * 1001 / 30000), frame)
  }
  assert.equal(outlineFrame(ntsc, 400), 299)
})

test('the edge moves in and out and gets softer, and what is certain stays so', () => {
  const plain = edgeCurve({ edge: 0, soft: 50 })
  for (let value = 0; value < 256; value++) assert.ok(Math.abs(plain[value] - value) <= 1)
  const [tight, wide] = [edgeCurve({ edge: 60, soft: 50 }), edgeCurve({ edge: -60, soft: 50 })]
  assert.ok(tight[128] < 80 && wide[128] > 175)
  for (const curve of [plain, tight, wide, edgeCurve({ edge: 0, soft: 0 }), edgeCurve({ edge: 100, soft: 100 })]) {
    assert.equal(curve[0], 0); assert.equal(curve[255], 255)
    for (let value = 1; value < 256; value++) assert.ok(curve[value] >= curve[value - 1])
  }
})

test('the export button says that the person is being outlined first', () => {
  assert.equal(exportButton({ stage: 'outlining', percent: 40 }).label, 'Outlining 40%')
})

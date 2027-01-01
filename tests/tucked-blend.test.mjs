// What stands behind a person can blend with the room there, such as a shadow set to multiply.
// On a layer of its own it would have nothing to blend with, and would cover the room.
import test from 'node:test'
import assert from 'node:assert/strict'

/** A canvas that writes down what is drawn on it, and how. */
function recording() {
  const canvas = { width: 0, height: 0, drawn: [] }
  const state = { globalCompositeOperation: 'source-over', globalAlpha: 1, filter: 'none' }
  const own = {
    canvas,
    clearRect: () => { canvas.drawn = [] },
    drawImage: picture => canvas.drawn.push({ picture, how: state.globalCompositeOperation }),
    getTransform: () => ({}),
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 5, actualBoundingBoxDescent: 1 }),
  }
  const context = new Proxy(own, {
    get: (at, name) => name in at ? at[name] : name in state ? state[name] : () => {},
    set: (_, name, value) => { state[name] = value; return true },
  })
  canvas.getContext = () => context
  return canvas
}
globalThis.document = { createElement: recording }
const { paint } = await import('../src/edit-canvas.ts')

test('a shadow set to multiply blends with the room behind the person', () => {
  const clip = { id: 'clip', kind: 'clip', media: 'm1', track: 't1', start: 0, length: 5, sourceStart: 0, effects: [], props: { behind: { with: 'own', edge: 0, soft: 0 } } }
  const layer = (id, blend) => ({ id, kind: 'image', media: 'm2', track: 't2', start: 0, length: 5, effects: [], props: { tuck: true, blend } })
  const media = (id, kind) => ({ id, kind, path: id, name: id, duration: 9, width: 90, height: 160, transcript: [] })
  const doc = { format: 'portrait', media: [media('m1', 'video'), media('m2', 'image')], tracks: [{ id: 't1', name: 'a' }, { id: 't2', name: 'b' }], items: [clip, layer('plain'), layer('shadow', 'multiply'), layer('over')] }
  const pictures = { clip: { width: 90, height: 160 }, plain: { width: 90, height: 160 }, shadow: { width: 90, height: 160 }, over: { width: 90, height: 160 } }
  const frame = Object.assign(recording(), { width: 90, height: 160 })
  paint(frame.getContext(), doc, 1, id => pictures[id], new Map())
  const flat = frame.drawn.at(-1).picture
  assert.equal(flat.drawn[0].picture, pictures.clip)
  const coats = flat.drawn.slice(1).map(({ picture, how }) => [picture.drawn.map(({ picture }) => Object.keys(pictures).find(id => pictures[id] === picture)).join(), how])
  assert.deepEqual(coats, [['plain', 'source-over'], ['shadow', 'multiply'], ['over', 'source-over']])
})

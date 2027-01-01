import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMedia, newEdit, parseEdit, placeMedia, serializeEdit, EFFECTS, SHAPES, TRANSITIONS } from '../src/edit-doc.ts'
import { runAction } from '../src/edit-actions.ts'
import { filterFamily, filters } from '../src/edit-filters.ts'
import { shapeOutline, shapeStart } from '../src/edit-shapes.ts'
import { bendPicture, effectDrift, effectFilter, noise } from '../src/edit-effect-canvas.ts'
import { captionLook } from '../src/edit-caption-look.ts'
import { ownStyles, provideStyles, readRecipe, readStyle, recipes, styleDraft } from '../src/edit-styles.ts'
import { workTurn } from '../src/agent-tools/prompt.ts'

function base(count = 2) {
  let doc = newEdit({ id: 'e', name: 'talk', now: 1 })
  const added = addMedia(doc, { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 20, width: 1920, height: 1080, transcript: [{ start: 0, end: 2, text: 'let us pray' }] })
  doc = added.doc
  for (let at = 0; at < count; at++) doc = placeMedia(doc, added.id, { track: doc.tracks[0].id, start: at * 20 })?.doc ?? doc
  return doc
}
const ctx = doc => ({ doc, time: 0, selection: [] })

test('no two effects, transitions, shapes or filters share a name, and the first ones are still there', () => {
  for (const list of [EFFECTS, TRANSITIONS, SHAPES]) {
    assert.equal(new Set(list.map(entry => entry.kind)).size, list.length)
    assert.equal(new Set(list.map(entry => entry.label)).size, list.length)
    for (const entry of list) assert.match(entry.kind, /^[a-z-]{1,24}$/)
  }
  for (const kind of ['punch-in', 'slow-zoom', 'colour-pop', 'black-white', 'glow', 'grain', 'leak', 'vignette']) assert.ok(EFFECTS.some(entry => entry.kind === kind), kind)
  for (const kind of ['crossfade', 'dip-black', 'quick-zoom', 'swipe', 'push', 'blur', 'iris', 'diagonal']) assert.ok(TRANSITIONS.some(entry => entry.kind === kind), kind)
  for (const name of ['Golden hour', 'Vivid', 'Nordic', 'Airy', 'Faded film', 'Deep sea', 'Amber', 'Noir']) assert.ok(filters[name], name)
  for (const name of Object.keys(filters)) assert.ok(filterFamily(name), name)
})

test('an edit with every effect, transition and shape saves and opens again', () => {
  let doc = base(TRANSITIONS.length)
  doc = { ...doc, items: doc.items.map((item, at) => ({ ...item, effects: at ? [] : EFFECTS.map(entry => entry.kind), transition: at ? { kind: TRANSITIONS[at].kind, length: 0.5 } : undefined })) }
  SHAPES.forEach(({ kind }, at) => { doc = runAction('add-shape', { doc, time: at * 3, selection: [] }, { shape: kind }).doc })
  const back = parseEdit(serializeEdit(doc))
  assert.equal(back.items.filter(item => item.kind === 'shape').length, SHAPES.length)
  assert.equal(back.items[0].effects.length, EFFECTS.length)
  assert.deepEqual(back.items.filter(item => item.kind === 'clip').slice(1).map(item => item.transition.kind), TRANSITIONS.slice(1).map(entry => entry.kind))
})

test('every shape is a closed outline that stays near its box', () => {
  for (const { kind } of SHAPES) {
    const d = shapeOutline(kind, 200, 100)
    assert.match(d, /^M[-\d.MLCQZ ]+Z$/, kind)
    const { width, height, color } = shapeStart(kind)
    assert.ok(width > 0 && height > 0 && /^#[0-9a-f]{6}$/.test(color), kind)
    // Ends of lines are on the outline; the points between them only pull on the curve.
    for (const [, x, y] of d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) assert.ok(Math.abs(x) <= 106 && Math.abs(y) <= 56, `${kind} ${x} ${y}`)
  }
  assert.notEqual(shapeOutline('rectangle', 200, 100, 5, 0), shapeOutline('rectangle', 200, 100, 5, 20))
  assert.notEqual(shapeOutline('star', 100, 100, 5), shapeOutline('star', 100, 100, 7))
})

test('effects follow the time of the clip alone, and nothing at no strength', () => {
  const kinds = EFFECTS.map(entry => entry.kind)
  assert.deepEqual(effectDrift(kinds, () => 0.7, 1.25, 4), effectDrift(kinds, () => 0.7, 1.25, 4))
  assert.deepEqual(effectDrift(kinds, () => 0, 1.25, 4), { zoom: 1, x: 0, y: 0, turn: 0 })
  assert.equal(effectDrift(['punch-in'], () => 1, 1, 4).zoom, 1.15)
  assert.equal(effectFilter(['black-white', 'colour-pop'], () => 1, 0, 100), 'grayscale(1) saturate(1.55) contrast(1.15)')
  assert.equal(bendPicture({}, 100, 100, 100, 100, kinds, () => 0, 0), undefined)
  for (let at = 0; at < 200; at++) assert.ok(noise(at, 3) >= 0 && noise(at, 3) < 1)
})

test('drifting effects never show the edge of the picture', () => {
  for (const kind of ['pan-left', 'pan-right', 'tilt-up', 'tilt-down', 'handheld', 'shake']) for (let t = 0; t <= 4; t += 0.05) for (const p of [0.3, 1]) {
    const { zoom, x, y, turn } = effectDrift([kind], () => p, t, 4)
    for (const [w, h] of [[16, 9], [9, 16]]) {
      const spareX = (w * zoom - w * Math.cos(turn) - h * Math.abs(Math.sin(turn))) / 2 / w, spareY = (h * zoom - h * Math.cos(turn) - w * Math.abs(Math.sin(turn))) / 2 / h
      assert.ok(Math.abs(x) <= spareX + 1e-9 && Math.abs(y) <= spareY + 1e-9, `${kind} ${t} ${p} ${w}`)
    }
  }
})

test('a style is applied by name, all of it or one part, to the edit or to one shot', () => {
  const doc = base()
  const all = runAction('apply-style', ctx(doc), { style: 'sunday message' }).doc
  assert.deepEqual(all.items.map(item => item.props.filter), ['Honey', 'Honey'])
  assert.equal(captionLook(all.items[0].props).letters, 'Uppercase')
  assert.equal(all.items[1].transition.kind, 'crossfade')
  assert.equal(all.items.length, 2, 'no title is made up')
  assert.equal(all.items[1].start, doc.items[1].start, 'nothing is cut')
  const colour = runAction('apply-style', ctx(doc), { style: 'Sunday message', only: 'Colour' }).doc
  assert.equal(colour.items[0].props.caption, undefined)
  assert.throws(() => runAction('apply-style', ctx(doc), { style: 'Noon' }), /no style called/)
  const one = runAction('apply-style', ctx(doc), { style: 'Old tape', item: doc.items[1].id }).doc
  assert.deepEqual(one.items.map(item => item.effects), [[], ['tape']])
})

test('own styles are found by name, told to the assistant, and need no video to be made', () => {
  const mine = readRecipe({ version: 1, own: true, name: 'My church', shot: 8, transition: 'none', filter: '', title: 'Bold', caption: 'Marker', captionSet: { captionCase: 'Uppercase', captionY: 500, scale: 20 }, titleSet: { color: '#ff0000', path: 'x' }, intensity: 40 })
  assert.deepEqual(mine.captionSet, { captionCase: 'Uppercase' }, 'a setting that does not fit is left out alone')
  assert.deepEqual(mine.titleSet, { color: '#ff0000' })
  provideStyles(() => [mine])
  try {
    assert.equal(ownStyles().length, 1)
    const next = runAction('apply-style', ctx(base()), { style: 'my church' }).doc
    assert.equal(next.items[0].props.captionCase, 'Uppercase')
    assert.equal(next.items[1].transition, undefined)
    assert.equal(next.items[0].props.filter, undefined)
    assert.match(workTurn({ request: 'x', doc: base(), time: 0, selection: [] }), /My church/)
  } finally { provideStyles(() => []) }
})

test('a style that is not one is refused, and every built-in one is a full style', () => {
  for (const recipe of recipes) assert.deepEqual({ ...readRecipe({ ...recipe, art: recipe.name }), category: 0, art: 0 }, { ...JSON.parse(JSON.stringify(recipe)), category: 0, art: 0 }, recipe.name)
  for (const bad of [null, 1, {}, { version: 2, name: 'Only a name' }, { ...recipes[0], name: ' ' }, { ...recipes[0], version: 3 }]) assert.equal(readRecipe(bad), null)
  // One bad setting is left out and named. The rest of the style stays.
  for (const [bad, part] of [[{ shot: 90 }, 'pace'], [{ filter: 'toString' }, 'color look'], [{ caption: 'x' }, 'caption style'], [{ transition: 'x' }, 'transition']]) {
    const { recipe, left } = readStyle({ ...recipes[0], ...bad })
    assert.deepEqual(left, [part])
    assert.equal(recipe.title, recipes[0].title)
  }
  assert.equal(styleDraft(base(), recipes[0], ['Captions']).items[0].props.caption, 'Serif')
})

test('every tile has a sample of its own that never uses the footage being edited', async () => {
  const { lookSample } = await import('../src/look-sample.ts')
  const { captionStyles } = await import('../src/edit-caption-look.ts')
  const { looks, isLook } = await import('../src/edit-workspace.ts')
  const { titles } = await import('../src/edit-properties.ts')
  const tabs = { Effects: EFFECTS.filter(entry => !isLook(entry.kind)).map(entry => entry.label), Transitions: TRANSITIONS.map(entry => entry.label), Colors: looks, Captions: captionStyles, Text: titles }
  for (const [tab, labels] of Object.entries(tabs)) for (const label of labels) {
    const { doc, seconds, still, pictures } = lookSample(tab, label)
    assert.equal(doc.format, 'landscape')
    assert.ok(still > 0 && still < seconds, `${tab} ${label}`)
    for (const url of pictures.values()) assert.match(url, /^data:image\/svg/)
  }
})

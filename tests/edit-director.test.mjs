import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, editDuration, parseEdit, serializeEdit } from '../src/edit-doc.ts'
import { recipes } from '../src/edit-styles.ts'
import { changes, scenes, scopeFor, validate, parseRequest, matchedTime, presets } from '../src/edit-director.ts'
import { commitStep, emptyHistory, stepBack, stepForward } from '../src/edit-history.ts'

function fixture() {
  let d = newEdit({ id: 'trip', name: 'Alpine', now: 1 })
  for (const name of ['Ridge', 'Lake reveal', 'Boat', 'Ridge']) {
    const m = addMedia(d, { kind: 'image', name, path: name + '.jpg', width: 640, height: 480, duration: 1 })
    d = placeMedia(m.doc, m.id, { track: 't1', start: editDuration(d) }).doc
  }
  return d
}
const run = (d, q) => [...changes(d, { pins: [], ...q })]
test('scene selection uses occurrence, not media identity', () => {
  const d = fixture()
  assert.equal(scopeFor(d, 'this shot', 5), 'i2')
  assert.equal(scopeFor(d, 'scene 4', 0), 'i4')
  assert.throws(() => scopeFor(d, 'Ridge', 0))
  assert.throws(() => scopeFor(d, 'shot 12', 0))
  assert.equal(scopeFor(d, 'Ridge', 0, 'i4'), 'i4')
  assert.equal(parseRequest('what did she say?', d, 0, undefined, [], []), undefined)
  assert.throws(() => run(newEdit({ id: 'e', name: 'test', now: 1 }), { recipe: recipes[1] }))
})
test('each streamed frame round trips and the accepted cut is one undo step', () => {
  const d = fixture(),
    source = serializeEdit(d)
  const frames = run(d, { recipe: recipes[1] })
  assert.ok(frames.length > 4)
  for (const f of frames) assert.deepEqual(parseEdit(serializeEdit(f.draft)), f.draft)
  assert.equal(editDuration(frames[0].draft), 14)
  assert.equal(serializeEdit(d), source)
  const end = frames.at(-1).draft
  const step = commitStep(emptyHistory(), d, end)
  const undo = stepBack(step.history, end)
  assert.equal(undo.doc, d)
  assert.equal(stepForward(undo.history, d).doc, end)
  assert.equal(matchedTime(d, end, 6), 3)
})
test('three independent variations and a follow-up that protects titles and music', () => {
  const d = fixture(),
    request = parseRequest('3 different cuts in 8 seconds', d, 0, undefined, [], [])
  const cuts = request.choices.map((recipe) => run(d, { ...request.options, recipe }).at(-1).draft)
  assert.equal(new Set(cuts.map((c) => serializeEdit(c))).size, 3)
  cuts.forEach((c) => assert.equal(editDuration(c), 8))
  const q = parseRequest(
    'Keep A’s title and music. Give the lake reveal and the next two shots B’s faster rhythm.',
    d,
    0,
    undefined,
    [],
    recipes,
  )
  assert.equal(q.index, 0)
  assert.deepEqual(q.options.pins, ['Titles', 'Mix'])
  assert.equal(q.options.pace, 2)
  assert.equal(run(d, q.options).length, 3)
  assert.throws(() => run(d, { ...q.options, scope: 'i4' }))
})
test('protect scenes, locked tracks and stale documents', () => {
  const d = fixture()
  assert.throws(() => run(d, { recipe: recipes[1], pins: ['scene:i4'] }), /lock/)
  assert.throws(() => run({ ...d, tracks: [{ ...d.tracks[0], locked: true }] }, { recipe: recipes[1] }), /Unlock/)
  assert.throws(() => validate(d, { ...d, id: 'elsewhere' }, []))
  assert.throws(() => run(d, { quieter: true }), /music/)
  assert.equal(run(d, { recipe: recipes[1], scope: 'i3' }).at(-1).draft.items[0], d.items[0])
})
test('malformed, unavailable or extended preset data', () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  try {
    for (const [value, expected] of [
      ['{', 0],
      ['{}', 0],
      [JSON.stringify([null, { ...recipes[0], shot: 99 }, { ...recipes[0], path: 'secret' }]), 1],
    ]) {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => value } })
      assert.equal(presets().length, expected)
      assert.ok(!JSON.stringify(presets()).includes('secret'))
    }
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw Error('restricted')
      },
    })
    assert.deepEqual(presets(), [])
  } finally {
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev)
    else delete globalThis.localStorage
  }
})

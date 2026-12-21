import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, editDuration, parseEdit, serializeEdit } from '../src/edit-doc.ts'
import { recipes } from '../src/edit-styles.ts'
import { changes, scenes, scopeFor, validate, parseRequest, matchedTime, presets, routeEdit, routeSwitch, describeChange } from '../src/edit-director.ts'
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

test('conversation examples resolve requested ordering, duration and title placement', () => {
  const d = fixture()
  const parse = (prompt, base = d) => parseRequest(prompt, base, 0, undefined, [], [])
  const cuts = parse('Give me three 30-second cuts of the same footage. Try a travel film, a music video and a documentary.')
  assert.deepEqual(cuts.choices, recipes.slice(0, 3))
  assert.equal(cuts.options.target, 30)
  const start = parse('Make a 10-second travel film. Start on the boat and end at the lake reveal.')
  const trip = run(d, { ...start.options, recipe: start.choices[0] }).at(-1).draft
  assert.equal(scenes(trip)[0].id, 'i3')
  assert.equal(scenes(trip).at(-1).id, 'i2')
  assert.equal(editDuration(trip), 10)
  const follow = parse('Actually, open with the boat. Save the lake reveal for the title.', trip)
  const revised = run(trip, follow.options).at(-1).draft
  assert.equal(revised.items.find((i) => i.kind === 'text').start, scenes(revised).at(-1).start)
  const extended = run(d, parse('Hold this shot for two more seconds.').options).at(-1).draft
  assert.equal(editDuration(extended), 18)
  assert.throws(() => parse('Start on the mountain.'))
  assert.throws(() => parse('Hold for 2 seconds'))
})
test('protect speech, source boundaries and locked music', () => {
  const m = addMedia(newEdit({ id: 'speaker', name: 'Test', now: 1 }), {
    kind: 'video',
    path: 'lecture.mp4',
    name: 'Lecture',
    width: 640,
    height: 480,
    duration: 10,
    transcript: [{ start: 4, end: 6, text: 'Stay', words: [{ start: 4, end: 6, text: 'Stay' }] }],
  })
  const d = placeMedia(m.doc, m.id, { track: 't1', start: 0 }).doc
  assert.equal(run(d, { recipe: recipes[1] }).at(-1).draft.items[0].length, 10)
  assert.throws(() => run(d, { hold: 2, scope: 'i1' }), /source/)
  const audio = addMedia(d, { kind: 'audio', name: 'Music', path: 'music.wav', duration: 10, width: 0, height: 0 })
  const mixed = placeMedia(audio.doc, audio.id, { track: 't1', start: 0 }).doc
  assert.throws(() => run(mixed, { quieter: true, pins: ['Mix'] }), /lock/)
  assert.equal(run(mixed, { quieter: true }).at(-1).draft.items[1].props.gain, -6)
  assert.deepEqual(run(mixed, { recipe: recipes[1], pins: ['Mix'] }).at(-1).draft.items[1], mixed.items[1])
})

test('mix the actual timing from a cut without changing the look or title', () => {
  const source = fixture()
  const [a, b] = recipes.slice(0, 2).map((recipe) => run(source, { recipe, target: 10 }).at(-1).draft)
  const timing = new Map(b.items.map((i) => [i.id, i.length]))
  const result = run(a, { rhythmOnly: true, timing, pins: ['Titles', 'Color'] }).at(-1).draft
  assert.deepEqual(
    scenes(result).map((i) => i.length),
    scenes(b).map((i) => i.length),
  )
  assert.deepEqual(
    scenes(result).map((i) => i.props.filter),
    scenes(a).map((i) => i.props.filter),
  )
  assert.equal(
    result.items.find((i) => i.kind === 'text'),
    a.items.find((i) => i.kind === 'text'),
  )
})

test('a target duration redistributes time from short shots to longer footage', () => {
  const d = fixture()
  d.items[0].length = 1
  d.items.slice(1).forEach((i) => (i.start -= 3))
  const result = run(d, { recipe: recipes[1], target: 10 }).at(-1).draft
  assert.ok(Math.abs(editDuration(result) - 10) < 0.002, String(editDuration(result)))
  assert.equal(scenes(result)[0].length, 1)
})
test('selected occurrence wins over playhead and a named rhythm is not a request to replace the look', () => {
  const d = fixture()
  assert.equal(scopeFor(d, 'hold this scene', 1, 'i3'), 'i3')
  assert.equal(parseRequest('Use B’s pacing', d, 0, undefined, [], recipes).index, undefined)
  assert.equal(parseRequest('make three 8s cuts', d, 0, undefined, [], []).choices.length, 3)
})
test('scene styles ignore unrelated locked visual tracks and overlays when counting the next shot', () => {
  const d = fixture()
  d.tracks.push({ id: 't2', name: 'overlay', locked: true })
  d.items.push({ ...d.items[0], track: 't2', id: 'extra', start: 1, length: 1 })
  const result = run(d, { scope: 'i1', count: 2, recipe: recipes[1] }).at(-1).draft
  assert.equal(result.items.find((i) => i.id === 'i2').length, 2)
  assert.deepEqual(result.items.at(-1), d.items.at(-1))
})
test('shorter edits do not leave a soundtrack or closing title over blank frames', () => {
  const d = fixture()
  const trip = run(d, { recipe: recipes[0] }).at(-1).draft
  const revised = run(trip, { recipe: recipes[1] }).at(-1).draft
  assert.equal(editDuration(revised), 8)
})

test('matchedTime follows source time through trim, move, rate and removal', () => {
  const video = (name, duration) =>
    addMedia(newEdit({ id: 'e', name: 'T', now: 1 }), { kind: 'video', name, path: name + '.mp4', width: 640, height: 360, duration })
  // One 20s clip: a trimmed piece keeps the same source moment, and clamps at its end.
  const m = video('a', 20)
  const a = placeMedia(m.doc, m.id, { track: 't1', start: 0 }).doc
  const trimmed = { ...a, items: a.items.map((i) => ({ ...i, length: 5 })) }
  assert.equal(matchedTime(a, trimmed, 3), 3)
  assert.equal(matchedTime(a, trimmed, 12), 5)
  assert.equal(matchedTime(a, trimmed, 20), 5)
  // Moved and played at double speed: timeline 15 in `a` is source 15,
  // which is (15-10)/2 = 2.5s into the moved piece.
  const moved = {
    ...a,
    items: a.items.map((i) => ({ ...i, start: 50, sourceStart: 10, length: 10, props: { rate: 2 } })),
  }
  assert.equal(matchedTime(a, moved, 15), 52.5)
  // Reordered shots follow their own shot, not their old timestamp.
  const m2 = addMedia(a, { kind: 'video', name: 'b', path: 'b.mp4', width: 640, height: 360, duration: 10 })
  const two = placeMedia(m2.doc, m2.id, { track: 't1', start: 20 }).doc
  const swapped = {
    ...two,
    items: two.items.map((i) => (i.id === 'i1' ? { ...i, start: 10 } : { ...i, start: 0 })),
  }
  assert.equal(matchedTime(two, swapped, 25), 5)
  assert.equal(matchedTime(two, swapped, 3), 13)
  // Removed shot: the playhead falls back to the same timestamp clamped to the new end.
  const removed = { ...two, items: two.items.filter((i) => i.id !== 'i2') }
  assert.equal(matchedTime(two, removed, 25), 20)
  assert.equal(matchedTime(two, removed, 3), 3)
  // No shot under the playhead in the old doc: clamp only.
  assert.equal(matchedTime(two, trimmed, 999), 5)
})

test('caption locks include the original transcript, translations and language selection', () => {
  const m = addMedia(newEdit({ id: 'a', name: 'Interview', now: 1 }), {
    kind: 'video',
    name: 'Guest',
    path: 'guest.mp4',
    duration: 5,
    width: 640,
    height: 360,
  })
  const base = placeMedia(m.doc, m.id, { track: 't1', start: 0 }).doc
  const draft = { ...base, media: base.media.map((i) => ({ ...i, language: 'fr' })) }
  assert.equal(validate(base, draft, []), true)
  for (const pin of ['Captions', 'scene:i1']) assert.throws(() => validate(base, draft, [pin]), /locked/)
})

test('every edit is routed by context, and a streaming preview is settled rather than lost', () => {
  assert.equal(routeEdit({ review: false, run: null }), 'commit')
  assert.equal(routeEdit({ review: false, run: { stream: undefined, before: false } }), 'amend')
  assert.equal(routeEdit({ review: false, run: { stream: {}, before: false } }), 'settle')
  assert.equal(routeEdit({ review: false, run: { stream: undefined, before: true } }), 'original')
  assert.equal(routeEdit({ review: true, run: null }), 'review')
  assert.equal(routeEdit({ review: true, run: { stream: {} } }), 'review')
})

test('matchedTime keeps the same source moment through compare, choose and revisit transfers', () => {
  const a = fixture()
  const b = a
  // identical documents never move the playhead
  for (const t of [0, 1.5, 3, editDuration(a)]) assert.equal(matchedTime(a, b, t), Math.min(t, editDuration(a)))
  // a shorter version clamps instead of leaving the timeline
  const shorter = { ...a, items: a.items.slice(0, 2) }
  assert.ok(matchedTime(a, shorter, editDuration(a)) <= editDuration(shorter))
  assert.ok(matchedTime(shorter, a, 0.5) >= 0)
})

test('describeChange says what a preview did to one item', () => {
  const a = fixture()
  const first = a.items[0]
  const shorter = { ...a, items: a.items.map((i) => (i.id === first.id ? { ...i, length: i.length / 2 } : i)) }
  assert.deepEqual(describeChange(a, shorter, first.id), [`Length ${first.length.toFixed(2)} s → ${(first.length / 2).toFixed(2)} s`])
  assert.deepEqual(describeChange(a, a, first.id), ['Unchanged.'])
  assert.deepEqual(describeChange(a, { ...a, items: a.items.slice(1) }, first.id), ['Removed by the preview.'])
  assert.deepEqual(describeChange({ ...a, items: a.items.slice(1) }, a, first.id), ['Added by the preview.'])
  assert.deepEqual(describeChange(a, a, 'nope'), [])
})

test('the example requests in the docs are understood or refused with a reason', () => {
  const d = fixture()
  const versions = recipes.slice(0, 3)
  const ok = [
    'Three 30-second cuts, a travel film, a music video and a documentary',
    'Keep A’s title and music. Give scene 2 and the next two shots B’s pacing',
    'Try 3 more cuts',
    'Make scene 2 faster',
    'Hold scene 1 for two more seconds',
    'Lower the music',
  ]
  for (const text of ok) assert.ok(parseRequest(text, d, 0, undefined, [], versions), text)
  // Unrelated text is not claimed, so the caller can say what does work instead of failing silently.
  assert.equal(parseRequest('what is the weather', d, 0, undefined, [], versions), undefined)
  assert.throws(() => parseRequest('Keep A’s title and music', d, 0, undefined, [], []), /variations first/)
})

test('switching modes keeps a preview: a stream or the original view is settled, a plain preview just switches', () => {
  assert.equal(routeSwitch({ review: false, run: null }), 'switch')
  assert.equal(routeSwitch({ review: false, run: { stream: undefined, before: false } }), 'switch')
  assert.equal(routeSwitch({ review: false, run: { stream: {}, before: false } }), 'settle')
  assert.equal(routeSwitch({ review: false, run: { stream: undefined, before: true } }), 'settle')
  assert.equal(routeSwitch({ review: true, run: null }), 'review')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, placeMedia, addMedia, addTrack, editDuration } from '../src/edit-doc.ts'
import { ACTIONS, actionById, actionCatalog, actionForKey, applyCalls, describeCall, keyOf, keysLabel, parseCalls, runAction, runCalls, sceneList, timelineSummary, unavailable } from '../src/edit-actions.ts'

function fixture() {
  let d = newEdit({ id: 'trip', name: 'Alpine', now: 1 })
  for (const name of ['Ridge', 'Lake', 'Boat']) {
    const m = addMedia(d, { kind: 'image', name, path: name + '.jpg', width: 640, height: 480, duration: 1 })
    d = placeMedia(m.doc, m.id, { track: 't1', start: editDuration(d) }).doc
  }
  return d
}
const ctx = (doc, time = 0, selection = []) => ({ doc, time, selection })

test('every action has a unique id, a description and typed parameters the assistant can be told about', () => {
  const ids = new Set()
  for (const action of ACTIONS) {
    assert.ok(!ids.has(action.id), 'duplicate id ' + action.id)
    ids.add(action.id)
    assert.ok(action.label && action.description && action.group, action.id)
    for (const param of action.params) {
      assert.ok(param.name && param.hint, action.id + ' param')
      if (param.type === 'choice') assert.ok(param.choices?.length, action.id + '.' + param.name)
    }
    assert.ok(actionCatalog().includes(`- ${action.id}(`))
  }
  assert.ok(ACTIONS.length >= 30)
})

test('items are named by scene number, id or selection, and bad targets say what to do', () => {
  const d = fixture()
  const [a, b] = sceneList(d)
  assert.equal(runAction('delete', ctx(d), { scene: 2 }).doc.items.some(i => i.id === b.id), false)
  assert.equal(runAction('delete', ctx(d, 0, [a.id])).doc.items.some(i => i.id === a.id), false)
  assert.equal(runAction('delete', ctx(d), { item: b.id }).doc.items.length, 2)
  assert.throws(() => runAction('delete', ctx(d), { scene: 9 }), /no scene 9/)
  assert.throws(() => runAction('delete', ctx(d), { item: 'i99' }), /no item/)
  assert.throws(() => runAction('nope', ctx(d)), /no action/)
})

test('cut actions split, trim, resize, move, duplicate and remove a range', () => {
  const d = fixture()
  const first = sceneList(d)[0]
  assert.equal(sceneList(runAction('split', ctx(d), { scene: 1, at: 0.5 }).doc).length, 4)
  assert.throws(() => runAction('split', ctx(d), { scene: 1, at: 50 }), /does not cross/)
  assert.ok(sceneList(runAction('trim-end', ctx(d), { scene: 1, at: 0.4 }).doc)[0].length < first.length)
  const headTrimmed = sceneList(runAction('trim-start', ctx(d, 0.3), { scene: 1 }).doc)[0]
  assert.equal(headTrimmed.start, 0.3)
  assert.ok(Math.abs(headTrimmed.length - (first.length - 0.3)) < 1e-6)
  assert.equal(sceneList(runAction('duplicate', ctx(d), { scene: 3 }).doc).length, 4)
  const shorter = runAction('delete-range', ctx(d), { start: 0.5, end: 1.5 }).doc
  assert.ok(Math.abs(editDuration(shorter) - (editDuration(d) - 1)) < 1e-6)
  assert.throws(() => runAction('delete-range', ctx(d), { start: 2, end: 1 }), /after the start/)
})

test('look and sound actions validate their values', () => {
  const d = fixture()
  const withEffect = runAction('set-effect', ctx(d), { scene: 1, kind: 'glow' }).doc
  assert.ok(sceneList(withEffect)[0].effects.includes('glow'))
  assert.throws(() => runAction('set-effect', ctx(withEffect), { scene: 1, kind: 'glow' }), /already on/)
  assert.throws(() => runAction('set-effect', ctx(d), { scene: 1, kind: 'sparkle' }), /one of/)
  const graded = runAction('set-filter', ctx(d), { scene: 2, name: 'noir' }).doc
  assert.equal(sceneList(graded)[1].props.filter, 'Noir')
  assert.throws(() => runAction('set-adjust', ctx(d), { scene: 1, property: 'opacity', value: 400 }), /goes from 0 to 100/)
  assert.equal(sceneList(runAction('set-adjust', ctx(d), { scene: 1, property: 'opacity', value: 40 }).doc)[0].props.opacity, 40)
  assert.throws(() => runAction('set-transition', ctx(d), { scene: 1, kind: 'blur' }), /Nothing comes before/)
  assert.equal(sceneList(runAction('set-transition', ctx(d), { scene: 2, kind: 'blur', length: 0.5 }).doc)[1].transition.kind, 'blur')
  assert.equal(sceneList(runAction('set-blend', ctx(d), { scene: 1, mode: 'screen' }).doc)[0].props.blend, 'screen')
})

test('text, tracks and project actions', () => {
  const d = fixture()
  const titled = runAction('add-text', ctx(d, 0.2), { text: 'Hello', length: 1 }).doc
  assert.ok(titled.items.some(i => i.kind === 'text' && i.text === 'Hello'))
  const text = titled.items.find(i => i.kind === 'text')
  assert.equal(runAction('edit-text', ctx(titled), { item: text.id, text: 'Bye' }).doc.items.find(i => i.id === text.id).text, 'Bye')
  assert.throws(() => runAction('edit-text', ctx(titled), { scene: 1, text: 'x' }), /text item/)
  const muted = runAction('mute-track', ctx(d), { track: 1 }).doc
  assert.equal(muted.tracks[0].muted, true)
  assert.throws(() => runAction('mute-track', ctx(muted), { track: 'Track 1' }), /already/)
  assert.throws(() => runAction('lock-track', ctx(d), { track: 7 }), /no track/)
  const more = runAction('add-track', ctx(d)).doc
  assert.equal(more.tracks.length, 2)
  assert.equal(runAction('rename-track', ctx(more), { track: 2, name: 'Titles' }).doc.tracks[1].name, 'Titles')
  assert.equal(runAction('set-format', ctx(d), { format: 'landscape' }).doc.format, 'landscape')
  const wide = runAction('set-format', ctx(d), { format: 'landscape' }).doc
  assert.throws(() => runAction('set-format', ctx(wide), { format: 'landscape' }), /changed nothing/)
  assert.equal(runAction('rename-edit', ctx(d), { name: 'Trip' }).doc.name, 'Trip')
})

test('locked tracks refuse changes', () => {
  const d = fixture()
  const locked = runAction('lock-track', ctx(d), { track: 1 }).doc
  assert.throws(() => runAction('delete', ctx(locked), { scene: 1 }), /locked/)
})

test('calls run in order and a failing call stops the list with its reason', () => {
  const d = fixture()
  const done = runCalls(d, [{ id: 'split', args: { scene: 1, at: 0.5 } }, { id: 'delete', args: { scene: 2 } }], { time: 0, selection: [] })
  assert.equal(sceneList(done.doc).length, 3)
  assert.equal(done.labels.length, 2)
  assert.throws(() => applyCalls(d, [{ id: 'delete', args: { scene: 1 } }, { id: 'delete', args: { scene: 9 } }]), /no scene 9/)
})

test('an assistant reply is read defensively', () => {
  const calls = parseCalls([
    { id: 'split', args: { scene: 1, at: 0.5, junk: { a: 1 } } },
    { id: 'drop-database', args: {} },
    { id: 'set-filter', args: { name: 'Noir', item: 4 } },
    'nope',
  ])
  assert.deepEqual(calls.map(c => c.id), ['split', 'set-filter'])
  assert.deepEqual(calls[0].args, { scene: 1, at: 0.5 })
  assert.deepEqual(parseCalls('x'), [])
  assert.match(describeCall(calls[0]), /^Split at the playhead: at 0.5s$/)
})

test('the assistant is shown the timeline with ids and scene numbers', () => {
  const d = fixture()
  const summary = timelineSummary(ctx(d, 1.5, [sceneList(d)[1].id]))
  assert.match(summary, /scene 1 Ridge/)
  assert.match(summary, /\[selected\]/)
  assert.match(summary, /Playhead at 1.5s/)
})

test('shortcuts map keys to actions and can be rebound', () => {
  assert.equal(keyOf({ key: 'S', ctrlKey: false, metaKey: false, shiftKey: true, altKey: false }), 'shift+s')
  assert.equal(keyOf({ key: 'd', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }), 'ctrl+d')
  assert.equal(keyOf({ key: 'Shift', ctrlKey: false, metaKey: false, shiftKey: true, altKey: false }), '')
  assert.equal(actionForKey('s').id, 'split')
  assert.equal(actionForKey('[').id, 'trim-start')
  assert.equal(actionForKey('s', { split: ['x'] }), undefined)
  assert.equal(actionForKey('x', { split: ['x'] }).id, 'split')
  assert.equal(keysLabel(['ctrl+d']), 'Ctrl D')
  const keys = ACTIONS.flatMap(a => a.keys ?? [])
  assert.equal(new Set(keys).size, keys.length, 'no key is bound twice')
})

test('menus can grey an action out and say why', () => {
  const d = fixture()
  assert.match(unavailable(actionById('split'), ctx(newEdit({ id: 'x', name: 'x', now: 1 }))), /Add something/)
  assert.equal(unavailable(actionById('split'), ctx(d, 0.5)), null)
  assert.match(unavailable(actionById('link'), ctx(d)), /two or more/)
  assert.match(unavailable(actionById('edit-text'), ctx(d, 0.5)), /Select a text/)
})

test('an assistant can ask for actions: valid ones become checklist items, impossible ones are left out with the reason', async () => {
  const { parseAssist, applyChanges } = await import('../src/edit-ai.ts')
  const d = fixture()
  const [a, b] = sceneList(d)
  const raw = JSON.stringify({
    reply: 'Done',
    ops: [
      { op: 'action', id: 'set-filter', args: { item: a.id, name: 'Noir' }, reason: 'moody' },
      { op: 'action', id: 'delete', args: { item: 'i99' } },
      { op: 'action', id: 'split', args: { item: b.id, at: b.start + 1 } },
      { op: 'action', id: 'format-disk', args: {} },
    ],
  })
  const result = parseAssist(raw, [], { doc: d, time: 0, selection: [] })
  assert.equal(result.changes.length, 2)
  assert.match(result.skipped[0], /no item i99/)
  assert.match(result.changes[0].label, /Set the color look/)
  const next = applyChanges(d, result.changes)
  assert.equal(sceneList(next).length, 4)
  assert.equal(sceneList(next)[0].props.filter, 'Noir')
  // Only the ticked items are applied.
  assert.equal(sceneList(applyChanges(d, [result.changes[1]])).length, 4)
  assert.equal(sceneList(applyChanges(d, [result.changes[1]]))[0].props, undefined)
})

test('hidden captions leave the video, but their words stay on the track', async () => {
  const { parseEdit, serializeEdit, trackWords } = await import('../src/edit-doc.ts')
  const { captionMap } = await import('../src/edit-canvas.ts')
  let d = newEdit({ id: 'talk', name: 'Talk', now: 1 })
  assert.throws(() => runAction('hide-captions', ctx(d), {}), /no captions/)
  const words = [{ start: 0, end: .5, text: 'Hello' }, { start: .5, end: 1, text: 'there' }]
  const added = addMedia(d, { kind: 'video', name: 'Talk', path: 'talk.mp4', width: 640, height: 480, duration: 5, transcript: [{ start: 0, end: 1, text: 'Hello there', words }] })
  d = placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
  assert.equal(captionMap(d).get('t1').length, 1)

  const { doc: hidden } = runAction('hide-captions', ctx(d), {})
  assert.equal(captionMap(hidden).get('t1'), undefined)
  assert.equal(trackWords(hidden, 't1').length, 2)
  assert.match(timelineSummary(ctx(hidden)), /captions hidden/)
  assert.throws(() => runAction('hide-captions', ctx(hidden), {}), /already hidden/)
  // It is still hidden after closing and opening the edit.
  assert.equal(captionMap(parseEdit(serializeEdit(hidden))).get('t1'), undefined)

  const { doc: shown } = runAction('show-captions', ctx(hidden), { track: '1' })
  assert.equal(captionMap(shown).get('t1').length, 1)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { ACTIONS, actionForKey } from '../src/edit-actions.ts'
import { bindKey, keysFor, resetKeys, unbindKey } from '../src/edit-keymap.ts'
import { snapToCentre } from '../src/edit-guides.ts'
import { parseEditKeys } from '../src/preferences.ts'

const split = ACTIONS.find(action => action.id === 'split')
const bound = ACTIONS.find(action => action.keys?.length && action.id !== 'split')

test('a key can be added to an action and then answers to it', () => {
  const result = bindKey({}, 'split', 'ctrl+b')
  assert.ok(result.ok)
  assert.deepEqual(keysFor('split', result.custom), [...split.keys, 'ctrl+b'])
  assert.equal(actionForKey('ctrl+b', result.custom)?.id, 'split')
})

test('keys already taken, or kept for the editor, are refused with the reason', () => {
  const taken = bindKey({}, 'split', bound.keys[0])
  assert.equal(taken.ok, false)
  assert.match(taken.reason, new RegExp(bound.label))
  assert.match(bindKey({}, 'split', 'ctrl+z').reason, /undo/)
  assert.equal(bindKey({}, 'split', '').ok, false)
})

test('keys can be removed, and an action goes back to its defaults', () => {
  const added = bindKey({}, 'split', 'ctrl+b').custom
  assert.deepEqual(keysFor('split', unbindKey(added, 'split', split.keys[0])), ['ctrl+b'])
  assert.deepEqual(keysFor('split', resetKeys(added, 'split')), split.keys)
  assert.deepEqual(keysFor('split', unbindKey({}, 'split', split.keys[0])), [], 'the last key can be removed')
})

test('a saved keymap survives a reload and drops anything that is not a key', () => {
  const custom = bindKey({}, 'split', 'ctrl+b').custom
  assert.deepEqual(parseEditKeys(JSON.parse(JSON.stringify(custom))), custom)
  assert.deepEqual(parseEditKeys({ split: ['<script>'], 'Bad Id': ['a'] }), { split: [] })
})

test('dragging near the centre snaps to it, and Alt-free drags far away are left alone', () => {
  assert.deepEqual(snapToCentre(1, -2), { x: 0, y: 0, onX: true, onY: true })
  assert.deepEqual(snapToCentre(10, 1), { x: 10, y: 0, onX: false, onY: true })
  assert.deepEqual(snapToCentre(-50, 50), { x: -50, y: 50, onX: false, onY: false })
})

test('export presets only use sizes, rates and loudness the export accepts', async () => {
  const { EXPORT_PRESETS, presetFor } = await import('../src/edit-presets.ts')
  for (const preset of EXPORT_PRESETS) {
    assert.ok([720, 1080, 1440, 2160].includes(preset.height), preset.id)
    assert.ok([24, 30, 60].includes(preset.fps), preset.id)
    assert.ok([0, -14, -16, -23].includes(preset.loudness), preset.id)
  }
  assert.equal(presetFor({ editResolution: 1080, editFps: 30, editLoudness: -14 }).id, 'short')
  assert.equal(presetFor({ editResolution: 2160, editFps: 60, editLoudness: 0 }), undefined)
})

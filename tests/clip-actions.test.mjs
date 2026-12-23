import assert from 'node:assert/strict'
import test from 'node:test'
import { CLIP_ACTIONS, CLIP_FIXED_KEYS, clipKeyLabel, clipKeyOf } from '../src/clip-actions.ts'
import { actionForKey, parseKeyMap, RESERVED_KEYS } from '../src/shared/keys.ts'

const press = (key, mods = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })

test('every Clips action has a unique id and its default keys are valid, free and not shared', () => {
  const ids = CLIP_ACTIONS.map(action => action.id)
  assert.equal(new Set(ids).size, ids.length)
  const seen = new Map()
  for (const action of CLIP_ACTIONS) for (const key of action.keys ?? []) {
    assert.ok(!seen.has(key), `${key} is on both ${seen.get(key)} and ${action.id}`)
    seen.set(key, action.id)
    assert.ok(!RESERVED_KEYS.includes(key) && !CLIP_FIXED_KEYS.includes(key), `${action.id} uses a kept key ${key}`)
    assert.deepEqual(parseKeyMap({ [action.id]: [key] })[action.id], [key], `${key} is not a key name the saved map accepts`)
  }
})

test('the keys Clips has always had still run the same actions', () => {
  const run = (key, mods) => actionForKey(CLIP_ACTIONS, clipKeyOf(press(key, mods)))?.id
  assert.equal(run('i'), 'mark-in')
  assert.equal(run('O'), 'mark-out')
  assert.equal(run('Enter'), 'add-clip')
  assert.equal(run('m'), 'add-marker')
  assert.equal(run('/'), 'find')
  assert.equal(run('e', { ctrlKey: true }), 'export')
  assert.equal(run('o', { metaKey: true }), 'open')
  assert.equal(run('ArrowLeft'), 'seek-back')
  assert.equal(run('ArrowRight', { shiftKey: true }), 'seek-forward-5')
  assert.equal(run('=', { ctrlKey: true }), 'zoom-in')
  assert.equal(run('+', { ctrlKey: true, shiftKey: true }), 'zoom-in')
  assert.equal(run('-', { ctrlKey: true }), 'zoom-out')
  assert.equal(run('_', { ctrlKey: true, shiftKey: true }), 'zoom-out')
  assert.equal(run('0', { ctrlKey: true }), 'zoom-fit')
  assert.equal(actionForKey(CLIP_ACTIONS, clipKeyOf(press('+', { code: 'NumpadAdd', ctrlKey: true }))).id, 'zoom-in')
  assert.equal(actionForKey(CLIP_ACTIONS, clipKeyOf(press('-', { code: 'NumpadSubtract', ctrlKey: true }))).id, 'zoom-out')
  assert.equal(actionForKey(CLIP_ACTIONS, clipKeyOf(press('0', { code: 'Numpad0', ctrlKey: true }))).id, 'zoom-fit')
})

test('a real key press keeps its Ctrl and Shift, which a browser event holds on its prototype', () => {
  class BrowserKeyEvent {
    #init
    constructor(init) { this.#init = { code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init } }
    get key() { return this.#init.key }
    get code() { return this.#init.code }
    get ctrlKey() { return this.#init.ctrlKey }
    get metaKey() { return this.#init.metaKey }
    get shiftKey() { return this.#init.shiftKey }
    get altKey() { return this.#init.altKey }
  }
  const run = init => actionForKey(CLIP_ACTIONS, clipKeyOf(new BrowserKeyEvent(init)))?.id
  assert.equal(run({ key: 'e', ctrlKey: true }), 'export')
  assert.equal(run({ key: 'o', metaKey: true }), 'open')
  assert.equal(run({ key: 'ArrowRight', shiftKey: true }), 'seek-forward-5')
  assert.equal(run({ key: '+', code: 'NumpadAdd', ctrlKey: true }), 'zoom-in')
  assert.equal(run({ key: 'e' }), actionForKey(CLIP_ACTIONS, 'e')?.id)
})

test('keys Clips handles itself are not claimed by any action', () => {
  for (const key of CLIP_FIXED_KEYS) assert.equal(actionForKey(CLIP_ACTIONS, key), undefined, key)
})

test('labels show every key an action answers to, with custom keys first', () => {
  assert.equal(clipKeyLabel('mark-in', {}), 'I')
  assert.equal(clipKeyLabel('export', {}), 'Ctrl E')
  assert.equal(clipKeyLabel('seek-back', {}), '←')
  assert.equal(clipKeyLabel('mark-in', { 'mark-in': ['x', 'ctrl+y'] }), 'X / Ctrl Y')
  assert.equal(clipKeyLabel('mark-in', { 'mark-in': [] }), '')
})

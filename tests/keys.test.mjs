import assert from 'node:assert/strict'
import test from 'node:test'
import { actionForKey, bindKey, keyOf, keysFor, keysLabel, needsFreeTyping, parseKeyMap, resetKeys, unbindKey } from '../src/shared/keys.ts'

const actions = [
  { id: 'one', label: 'One', group: 'A', keys: ['a'] },
  { id: 'two', label: 'Two', group: 'A', keys: ['ctrl+b', 'b'] },
  { id: 'none', label: 'None', group: 'B' },
]
const press = (key, mods = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })

test('a key press becomes a canonical name', () => {
  assert.equal(keyOf(press('S')), 's')
  assert.equal(keyOf(press('d', { ctrlKey: true })), 'ctrl+d')
  assert.equal(keyOf(press('z', { metaKey: true, shiftKey: true })), 'ctrl+shift+z')
  assert.equal(keyOf(press('ArrowLeft', { shiftKey: true })), 'shift+arrowleft')
  assert.equal(keyOf(press(' ')), 'space')
  assert.equal(keyOf(press('Shift', { shiftKey: true })), '')
  assert.equal(keysLabel(['ctrl+shift+z']), 'Ctrl Shift Z')
  assert.equal(keysLabel([]), '')
})

test('an action answers to its own keys over its defaults, and to nothing when emptied', () => {
  assert.deepEqual(keysFor(actions, 'two', {}), ['ctrl+b', 'b'])
  assert.deepEqual(keysFor(actions, 'two', { two: ['x'] }), ['x'])
  assert.deepEqual(keysFor(actions, 'none', {}), [])
  assert.equal(actionForKey(actions, 'a')?.id, 'one')
  assert.equal(actionForKey(actions, 'b')?.id, 'two')
  assert.equal(actionForKey(actions, 'b', { two: [] }), undefined)
  assert.equal(actionForKey(actions, 'a', { one: ['q'] }), undefined)
  assert.equal(actionForKey(actions, ''), undefined)
})

test('binding refuses reserved keys, fixed keys and keys another action has, and keeps three at most', () => {
  assert.equal(bindKey(actions, {}, 'one', 'ctrl+z').ok, false)
  assert.match(bindKey(actions, {}, 'one', 'space', ['space']).reason, /cannot be changed/)
  assert.match(bindKey(actions, {}, 'one', 'b').reason, /“Two”/)
  assert.equal(bindKey(actions, {}, 'one', '').ok, false)
  let custom = {}
  for (const key of ['q', 'w', 'e', 'r']) custom = bindKey(actions, custom, 'none', key).custom
  assert.deepEqual(custom.none, ['w', 'e', 'r'])
  assert.deepEqual(bindKey(actions, { one: ['a'] }, 'one', 'a').custom.one, ['a'])
})

test('keys can be removed and an action reset, without touching the map passed in', () => {
  const start = Object.freeze({ one: Object.freeze(['x']) })
  assert.deepEqual(unbindKey(actions, start, 'one', 'x').one, [])
  assert.deepEqual(resetKeys(start, 'one'), {})
  assert.deepEqual(start, { one: ['x'] })
})

test('plain keys need a free text box, keys held with Ctrl or Alt do not', () => {
  for (const key of ['i', 'enter', '/', 'shift+arrowleft', 'f2']) assert.equal(needsFreeTyping(key), true, key)
  for (const key of ['ctrl+e', 'alt+arrowup', 'ctrl+shift+z', 'shift+alt+x']) assert.equal(needsFreeTyping(key), false, key)
})

test('saved bindings keep real key names and drop everything else', () => {
  assert.deepEqual(parseKeyMap({ one: ['a', 'a', 'ctrl+b', '<x>', 5], 'Bad Id': ['a'], two: 'a' }), { one: ['a', 'ctrl+b'] })
  assert.deepEqual(parseKeyMap([]), {})
  assert.deepEqual(parseKeyMap({ one: ['a', 'b', 'c', 'd'] }).one, ['a', 'b', 'c'])
})

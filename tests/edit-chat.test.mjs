import assert from 'node:assert/strict'
import test from 'node:test'
import { forgetChat, readChat, saveChat } from '../src/edit-chat.ts'
import { createLog, splitLog, tidyLog } from '../src/agent-tools/log.ts'
import { whereChanged } from '../src/edit-director.ts'

function memory(limit = Infinity) {
  const map = new Map()
  return {
    map, get length() { return map.size }, key: at => [...map.keys()][at] ?? null,
    getItem: key => map.get(key) ?? null, removeItem: key => map.delete(key),
    setItem(key, value) {
      const size = [...map].reduce((sum, [name, text]) => sum + (name === key ? 0 : text.length), value.length)
      if (size > limit) throw Error('full')
      map.set(key, value)
    },
  }
}
const chat = (at, text = 'Make it shorter') => ({
  at, turns: [{ request: text, reply: 'Done.', steps: ['Cut a pause'] }], planned: 'finish',
  lines: [{ who: 'me', text }, { card: { label: text, status: 'done', who: 'Claude Code', reply: 'Done.', changes: [{ label: 'Cut a pause' }], length: [60, 41], seconds: 23, log: [{ kind: 'look', text: 'Reading what is said' }, { kind: 'change', text: 'Cut a pause' }] } }],
})

test('a chat comes back as it was, with what is needed to go on from it', () => {
  const store = memory()
  saveChat(store, 'a', chat(5))
  assert.deepEqual(readChat(store, 'a'), chat(5))
  forgetChat(store, 'a')
  assert.deepEqual(readChat(store, 'a'), { at: 0, lines: [], turns: [] })
})

test('damaged or foreign data is left out, not shown', () => {
  const store = memory()
  store.setItem('minividcut.edit-chat.v1:a', '{nope')
  assert.deepEqual(readChat(store, 'a').lines, [])
  store.setItem('minividcut.edit-chat.v1:a', JSON.stringify({ lines: [{ who: 'boss', text: 'x' }, { who: 'me', text: 'hi' }, { card: { label: 1 } }], turns: 'x', planned: 'steal' }))
  const read = readChat(store, 'a')
  assert.deepEqual(read.lines, [{ who: 'me', text: 'hi' }])
  assert.equal(read.planned, undefined)
})

test('when there is no room the chat used longest ago makes way', () => {
  const one = JSON.stringify(chat(1)).length
  const store = memory(one * 2.5)
  saveChat(store, 'old', chat(1)); saveChat(store, 'mid', chat(2)); saveChat(store, 'new', chat(3))
  assert.equal(readChat(store, 'old').lines.length, 0)
  assert.equal(readChat(store, 'mid').lines.length, 2)
  assert.equal(readChat(store, 'new').lines.length, 2)
})

test('the log tells what was said and done in order', () => {
  const log = createLog()
  log.said('Let me '); log.said('look.')
  log.began(1, 'Reading what is said…'); assert.equal(log.entries.at(-1).now, true)
  log.ended(1, {})
  log.began(2, 'Editing'); log.ended(2, { change: 'Cut “um”' })
  log.began(3, 'Editing'); log.ended(3, { failed: true })
  log.said('Half'); log.restart(); log.said('All done.')
  assert.deepEqual(log.entries, [
    { kind: 'say', text: 'Let me look.' }, { kind: 'look', text: 'Reading what is said' }, { kind: 'change', text: 'Cut “um”' }, { kind: 'say', text: 'All done.' }])
  const { before, saying } = splitLog(log.entries)
  assert.equal(saying, 'All done.'); assert.equal(before.length, 3)
  assert.equal(tidyLog([{ kind: 'look', text: 'a' }, { kind: 'look', text: 'a' }, { kind: 'change', text: 'a' }]).length, 2)
})

test('a change is shown where it was made, not where things only moved along', () => {
  const doc = items => ({ items, tracks: [], media: [] })
  const clip = (id, start, length, more) => ({ id, kind: 'clip', start, length, track: 't', media: 'm', sourceStart: 0, ...more })
  const before = doc([clip('a', 0, 10), clip('b', 10, 10), clip('c', 20, 5)])
  assert.equal(whereChanged(before, doc([clip('a', 0, 10), clip('b', 10, 6), clip('c', 16, 5)])), 15.4)
  assert.equal(whereChanged(before, doc([clip('a', 0, 10), clip('c', 10, 5)])), 10)
  assert.equal(whereChanged(before, doc([...before.items, clip('d', 22, 1)])), 22)
})

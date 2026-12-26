import assert from 'node:assert/strict'
import test from 'node:test'
import { beforeClosing, closeWindow, closingWaitsFor, lastBeforeClosing, settleWork } from '../src/closing.ts'

const window = (log, closeAnyway = false) => ({
  heard: async () => { log.push('heard') },
  closeAnyway: async () => { log.push('asked'); return closeAnyway },
  leave: async () => { log.push('left') },
})
const later = (log, name) => new Promise(resolve => setTimeout(() => { log.push(name); resolve() }, 5))

test('everything is saved, and an update put in place, before the window goes', async () => {
  const log = []
  const stops = [
    beforeClosing(async () => { await later(log, 'saved'); return true }),
    lastBeforeClosing(async () => { log.push('updated') }),
  ]
  // A save whose screen is already gone still counts.
  closingWaitsFor(later(log, 'earlier'))
  await closeWindow(window(log))
  assert.equal(log[0], 'heard')
  assert.deepEqual(log.slice(1, 3).sort(), ['earlier', 'saved'])
  assert.deepEqual(log.slice(3), ['updated', 'left'])
  stops.forEach(stop => stop())
})

test('a save that fails, throws or never ends is asked about, and the window can stay', async () => {
  for (const save of [() => false, () => { throw new Error('full') }, () => new Promise(() => {})]) {
    const stop = beforeClosing(save)
    const stay = []
    await closeWindow(window(stay), 20)
    assert.deepEqual(stay, ['heard', 'asked'])
    const go = []
    await closeWindow(window(go, true), 20)
    assert.deepEqual(go, ['heard', 'asked', 'left'])
    stop()
  }
  assert.equal(await settleWork(), true)
})

test('closing twice while saving closes once, and a failed update does not keep the window open', async () => {
  const log = []
  const stops = [beforeClosing(() => later(log, 'saved').then(() => true)), lastBeforeClosing(async () => { throw new Error('no') })]
  await Promise.all([closeWindow(window(log)), closeWindow(window(log))])
  assert.deepEqual(log, ['heard', 'heard', 'saved', 'left'])
  stops.forEach(stop => stop())
})

import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

const saved = new Map()
globalThis.localStorage = {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, String(value)),
}
const { closeClipActions, initialUi, selectCaptionsOpen, setCaptionsOpen, setClipActions, setGuide, setMuted, setPanel, ui } =
  await import('../src/clips/ui-store.ts')

beforeEach(() => { saved.clear(); ui.setState(initialUi(), true) })
const get = () => ui.getState()

test('Captions is the panel shown at first', () => {
  assert.equal(get().panel, 'captions')
  assert.equal(selectCaptionsOpen(get()), true)
})

test('closing the panel falls back to Captions, so one panel is always open', () => {
  setPanel('music')
  assert.equal(get().panel, 'music')
  setPanel(null)
  assert.equal(get().panel, 'captions')
  setPanel('frame')
  setPanel(current => current === 'frame' ? null : current)
  assert.equal(get().panel, 'captions')
})

test('closing Captions leaves another open panel alone', () => {
  setPanel('design')
  setCaptionsOpen(false)
  assert.equal(get().panel, 'design')
  setCaptionsOpen(true)
  assert.equal(get().panel, 'captions')
})

test('setters take a value or an update, like React state', () => {
  setMuted(value => !value)
  assert.equal(get().muted, true)
  setClipActions(4)
  closeClipActions()
  assert.equal(get().clipActions, null)
})

test('the picture guide is remembered for the next session', () => {
  setGuide('thirds')
  assert.equal(get().guide, 'thirds')
  assert.equal(saved.get('minividcut.clip-guide'), 'thirds')
  assert.equal(initialUi().guide, 'thirds')
})

test('an unknown saved guide shows none', () => {
  saved.set('minividcut.clip-guide', 'grid-of-nine')
  assert.equal(initialUi().guide, 'off')
})

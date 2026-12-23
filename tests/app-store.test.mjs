import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

const saved = new Map()
globalThis.localStorage = {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, String(value)),
}
const { app, initialApp, setAppTab, setPreferences } = await import('../src/app-store.ts')
const { readPreferences } = await import('../src/preferences.ts')

beforeEach(() => { saved.clear(); app.setState(initialApp(), true) })
const get = () => app.getState()

test('the window opens on Home with Settings closed', () => {
  assert.equal(get().appTab, 'projects')
  assert.equal(get().settingsOpen, false)
  assert.equal(get().recordingNow, false)
})

test('new work starts in the person’s default shape and quality', () => {
  setPreferences({ ...get().preferences, defaultFormat: 'landscape', defaultQuality: 'lossless' })
  const next = initialApp()
  assert.equal(next.draftFormat, 'landscape')
  assert.equal(next.draftQuality, 'lossless')
})

test('changed preferences are saved for next time', () => {
  const changed = { ...get().preferences, aiUseGpu: !get().preferences.aiUseGpu }
  setPreferences(changed)
  assert.equal(get().preferences, changed)
  assert.equal(readPreferences(localStorage).aiUseGpu, changed.aiUseGpu)
})

test('setters take a value or an update', () => {
  setAppTab('clips')
  setAppTab(tab => tab === 'clips' ? 'edits' : tab)
  assert.equal(get().appTab, 'edits')
})

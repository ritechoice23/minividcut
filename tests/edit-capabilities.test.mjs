// E72 — the three parts of Edits that can be withdrawn independently, and the
// promise that withdrawing one never costs anybody their work.
import test from 'node:test'
import assert from 'node:assert/strict'
import { CAPABILITIES, DEFAULT_SWITCHES, editCapabilities, parseSwitches } from '../src/edit-capabilities.ts'
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/preferences.ts'
import { newEdit, addMedia, placeMedia, parseEdit, serializeEdit, splitAt } from '../src/edit-doc.ts'
import { readFile } from 'node:fs/promises'

const desktop = { desktop: true }
const withSwitches = (switches) => ({ ...DEFAULT_PREFERENCES, editSwitches: { ...DEFAULT_SWITCHES, ...switches } })

test('everything is on until a build says otherwise', () => {
  const able = editCapabilities(DEFAULT_PREFERENCES, desktop)
  for (const name of CAPABILITIES) assert.equal(able[name].on, true, `${name} was off by default`)
  for (const name of CAPABILITIES) assert.equal(able[name].why, '')
})

test('each switch acts alone, and says why', () => {
  for (const off of CAPABILITIES) {
    const able = editCapabilities(withSwitches({ [off]: false }), desktop)
    assert.equal(able[off].on, false, `${off} stayed on`)
    assert.match(able[off].why, /\w/, `${off} gave no reason`)
    for (const other of CAPABILITIES) {
      if (other !== off) assert.equal(able[other].on, true, `turning ${off} off also took ${other}`)
    }
  }
})

test('the browser has no renderer, whatever the switch says', () => {
  assert.equal(editCapabilities(DEFAULT_PREFERENCES, { desktop: false }).renderer.on, false)
  assert.match(editCapabilities(DEFAULT_PREFERENCES, { desktop: false }).renderer.why, /desktop app/)
  // A withdrawn renderer explains that the edit itself is safe.
  assert.match(editCapabilities(withSwitches({ renderer: false }), desktop).renderer.why, /still saved/)
})

test('saved settings survive, and anything unreadable falls back to on', () => {
  assert.deepEqual(parseSwitches(undefined), DEFAULT_SWITCHES)
  assert.deepEqual(parseSwitches('nonsense'), DEFAULT_SWITCHES)
  assert.deepEqual(parseSwitches({ styles: false }), { ...DEFAULT_SWITCHES, styles: false })
  assert.deepEqual(parseSwitches({ styles: 'no' }), DEFAULT_SWITCHES)
  assert.deepEqual(parseSwitches({ nonsense: false }), DEFAULT_SWITCHES)

  const saved = JSON.stringify({ editSwitches: { renderer: false } })
  assert.deepEqual(parsePreferences(saved).editSwitches, { ...DEFAULT_SWITCHES, renderer: false })
  assert.deepEqual(parsePreferences(null).editSwitches, DEFAULT_SWITCHES)
})

test('an edit made with everything on still opens and edits with everything off', () => {
  const raw = newEdit({ name: 'Trip', id: 'e1', now: 0 })
  const added = addMedia(raw, { kind: 'video', name: 'a.mp4', path: '/a.mp4', duration: 60, width: 1920, height: 1080 })
  const rich = placeMedia(added.doc, added.id, { start: 0, track: 't1' }).doc

  const able = editCapabilities(withSwitches({ assistant: false, styles: false, renderer: false }), desktop)
  for (const name of CAPABILITIES) assert.equal(able[name].on, false)

  // Reading it back, cutting it and writing it again owe nothing to the switches.
  const reopened = parseEdit(serializeEdit(rich))
  assert.deepEqual(reopened, rich)
  const cut = splitAt(reopened, reopened.items[0].id, 20)
  assert.equal(cut.items.length, 2)
  assert.deepEqual(parseEdit(serializeEdit(cut)), cut)
})

test('every capability has words for the Settings screen', async () => {
  const source = await readFile(new URL('../src/Settings.tsx', import.meta.url), 'utf8')
  // The screen is driven by CAPABILITIES, so a new one must not appear unlabelled.
  for (const name of CAPABILITIES) {
    assert.match(source, new RegExp(`\\b${name}:\\s*\\{ label:`), `${name} needs a label and hint in Settings`)
  }
  assert.match(source, /id: 'editing'/, 'the Editing section must be listed in the nav')
  assert.match(source, /editSwitches/, 'the screen must write the switches')
})

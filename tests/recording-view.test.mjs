import assert from 'node:assert/strict'
import test from 'node:test'
import * as layout from '../src/recording/layout.ts'
import { DEFAULTS, MAX_SAVED_LOOKS, readPreferences } from '../src/recording/studio.ts'
import * as scenes from '../src/recording/scenes.ts'
import * as settings from '../src/recording/device-settings.ts'
import { endsStream, reason, startPrompt } from '../src/recording/prompts.ts'

const source = (id, kind, deviceId = `device-${id}`) => ({ id, kind, deviceId })
const tile = (id, rect = layout.FULL) => ({ source: id, rect, crop: layout.FULL, zoom: 1.5, panX: .2, panY: .8, fit: false, mirror: true, circle: false, border: false })
const session = ({ sources = [], phase = 'setup', tiles = [], portrait = false } = {}) => ({ sources, phase, scene: { revision: 3, tiles }, output: { portrait } })

test('a session with nothing to show is not taken over after a reload', () => {
  assert.equal(scenes.adoptedScenes(session({ sources: [source('mic', 'microphone')] })), null)
})

test('a reloaded window takes over what the running session draws, by hand in its own orientation only', () => {
  const tiles = [tile('screen'), tile('camera', { x: .7, y: .7, w: .2, h: .2 })]
  const adopted = scenes.adoptedScenes(session({ sources: [source('screen', 'display'), source('camera', 'camera')], tiles, portrait: true }))
  assert.equal(adopted.selected, 'screen')
  for (const side of ['landscape', 'portrait']) {
    assert.deepEqual(adopted.scenes[side].order, ['screen', 'camera'])
    assert.deepEqual(adopted.scenes[side].framing.camera, { crop: layout.FULL, zoom: 1.5, panX: .2, panY: .8, fit: false, mirror: true })
  }
  assert.equal(adopted.scenes.portrait.manual, tiles)
  assert.equal(adopted.scenes.landscape.manual, null)
  // A take that is running is taken over even before anything is drawn.
  const running = scenes.adoptedScenes(session({ phase: 'recording' }))
  assert.equal(running.selected, null)
  assert.equal(running.scenes.landscape.manual, null)
  assert.equal(running.scenes.portrait.manual, null)
})

test('a new picture goes into both layouts with each orientation’s preset, and leaves both at once', () => {
  const next = session({ sources: [source('camera', 'camera'), source('screen', 'display')] })
  const screen = scenes.screenIn(next)
  assert.equal(screen('screen'), true)
  assert.equal(screen('camera'), false)
  assert.equal(screen('gone'), false, 'a source that is not there counts as a camera')
  let all = scenes.withPicture(scenes.emptyScenes(), 'camera', screen, { landscape: 'side', portrait: 'stacked' })
  all = scenes.withPicture(all, 'other', screen, { landscape: 'side', portrait: 'stacked' })
  assert.equal(all.landscape.preset, 'side')
  assert.equal(all.portrait.preset, 'stacked')
  const without = scenes.withoutSources(all, ['camera', 'other'])
  assert.deepEqual(without.landscape.order, [])
  assert.deepEqual(without.portrait.order, [])
})

test('a screen area arrives in both layouts with the approved region', () => {
  const crop = { x: .1, y: .2, w: .5, h: .4 }
  const all = scenes.withArea(scenes.emptyScenes(), 'area', () => true, crop)
  for (const side of ['landscape', 'portrait']) {
    assert.deepEqual(all[side].order, ['area'])
    assert.deepEqual(all[side].framing.area.crop, crop)
  }
})

test('windows ticked in Windows mode are found in the order they were ticked, leaving out ones already there', () => {
  const next = session({ sources: [source('a', 'window', 'w1'), source('b', 'window', 'w2'), source('c', 'window', 'w3')] })
  assert.deepEqual(scenes.addedWindows(next, ['w3', 'w1', 'w2', 'missing'], [{ id: 'b' }]), ['c', 'a'])
  const all = scenes.withWindows(scenes.emptyScenes(), ['c', 'a'], () => true)
  assert.deepEqual(all.landscape.order, ['c', 'a'])
  assert.deepEqual(all.portrait.order, ['c', 'a'])
})

test('a region stays on the same part of a picture that is turned', () => {
  const region = { x: .1, y: .2, w: .3, h: .4 }
  const near = (a, b) => ['x', 'y', 'w', 'h'].forEach(key => assert.ok(Math.abs(a[key] - b[key]) < 1e-9, `${key} ${a[key]} ${b[key]}`))
  near(layout.turnedRegion(region, 90), { x: .4, y: .1, w: .4, h: .3 })
  near(layout.turnedRegion(layout.turnedRegion(region, 90), 270), region)
  near(layout.turnedRegion(layout.turnedRegion(region, 90), 90), layout.turnedRegion(region, 180))
  assert.equal(layout.turnBy(undefined, 90), 90)
  assert.equal(layout.turnBy(270, 90), 0)
  assert.equal(layout.turnBy(0, -90), 270)
  const plain = scenes.withPicture(scenes.emptyScenes(), 'a', () => false, { landscape: 'side', portrait: 'stacked' }).landscape
  assert.equal(layout.turnFraming(plain, 'a', 90), plain)
  const cropped = layout.reframe(plain, 'a', { crop: region, zoom: 2 }, false)
  const turned = layout.turnFraming(cropped, 'a', 90).framing.a
  near(turned.crop, { x: .4, y: .1, w: .4, h: .3 })
  assert.equal(turned.zoom, 2)
})

test('a camera stays turned the next time, and settings from before turning existed still open', () => {
  assert.deepEqual(readPreferences(JSON.stringify({ version: 1 })).turns, {})
  assert.deepEqual(readPreferences(JSON.stringify({ version: 1, turns: { cam: 90, odd: 45, up: 0 } })).turns, { cam: 90 })
  const preferences = { ...DEFAULTS, turns: { cam: 90, room: 180 } }
  assert.equal(settings.savedSettings(source('1', 'camera', 'cam'), preferences).turn, 90)
  assert.equal(settings.savedSettings(source('2', 'phone', 'room'), preferences).turn, null)
  assert.deepEqual(settings.turnsWith(preferences.turns, 'cam', 0), { room: 180 })
})

test('reconnecting a phone’s microphone pairs the phone again', () => {
  const sources = [source('1', 'phone', 'room'), source('2', 'microphone', 'phone-mic:room'), source('3', 'microphone', 'usb')]
  assert.equal(settings.phoneBehind(sources, '1'), '1')
  assert.equal(settings.phoneBehind(sources, '2'), '1')
  assert.equal(settings.phoneBehind(sources, '3'), undefined)
})

test('the crop tool gets the shape of the tile in output pixels', () => {
  const tiles = [tile('wide', { x: 0, y: 0, w: .5, h: 1 })]
  assert.equal(scenes.tileSpace(tiles, 'wide', false), 8 / 9)
  assert.equal(scenes.tileSpace(tiles, 'wide', true), 9 / 32)
  assert.equal(scenes.tileSpace(tiles, 'hidden', false), null)
})

test('a device gets back only the settings that were kept for it and apply to its kind', () => {
  const look = { exposure: 1 }
  const cutout = { mode: 'blur' }
  const preferences = {
    ...DEFAULTS, looks: { cam: look, mic: look }, cutouts: { cam: cutout, mic: cutout }, gains: { mic: -6, cam: 0 }, boosts: { mic: 10, cam: 20 },
    clean: ['mic', 'cam'], cancel: ['mic'], unheard: ['mic', 'cam'],
  }
  assert.deepEqual(settings.savedSettings(source('1', 'camera', 'cam'), preferences),
    { look, turn: null, cutout, gain: null, boost: null, clean: false, cancel: false, unheard: false })
  assert.deepEqual(settings.savedSettings(source('2', 'microphone', 'mic'), preferences),
    { look, turn: null, cutout: null, gain: -6, boost: 10, clean: true, cancel: true, unheard: true })
  assert.deepEqual(settings.savedSettings(source('3', 'phone', 'new'), preferences),
    { look: null, turn: null, cutout: null, gain: null, boost: null, clean: false, cancel: false, unheard: false })
})

test('per-device preferences are put in, taken out and replaced without duplicates', () => {
  assert.deepEqual(settings.listedWith(['a', 'b'], 'a', true), ['b', 'a'])
  assert.deepEqual(settings.listedWith(['a', 'b'], 'a', false), ['b'])
  assert.deepEqual(settings.unheardWith(['a', 'b'], ['b', 'c'], false), ['a', 'b', 'c'])
  assert.deepEqual(settings.unheardWith(['a', 'b'], ['b', 'c'], true), ['a'])
  assert.deepEqual(settings.boostsWith({ a: 10, b: 20 }, 'a', 0), { b: 20 })
  assert.deepEqual(settings.boostsWith({ b: 20 }, 'a', 10), { b: 20, a: 10 })
  const look = { exposure: 0 }
  const saved = Array.from({ length: MAX_SAVED_LOOKS }, (_, index) => ({ id: `${index}`, label: `Look ${index}`, look }))
  const next = settings.savedLooksWith(saved, { id: 'new', label: 'LOOK 0', look })
  assert.equal(next.length, MAX_SAVED_LOOKS)
  assert.equal(next.at(-1).id, 'new')
  assert.ok(!next.some(item => item.id === '0'), 'the same name in another case is replaced')
  const full = settings.savedLooksWith(saved, { id: 'more', label: 'Another', look })
  assert.equal(full.length, MAX_SAVED_LOOKS)
  assert.equal(full[0].id, '1', 'the oldest is dropped when the list is full')
  const controls = [{ id: 'focus', value: 3, auto: true }, { id: 'exposure', value: 1, auto: false }]
  assert.deepEqual(settings.controlsWith(controls, 'focus', 7), [{ id: 'focus', value: 7, auto: false }, controls[1]])
  assert.deepEqual(settings.controlsWith(controls, 'exposure', null), [controls[0], { id: 'exposure', value: 1, auto: true }])
})

const check = { previous: null, silent: false, display: false, globalKeys: true, screenControls: true, shield: true, minimize: true, exporting: false }

test('a take with nothing to point out starts without asking', () => {
  assert.equal(startPrompt(check), null)
})

test('starting a take explains what is unusual about it, most important first', () => {
  const silent = startPrompt({ ...check, silent: true, exporting: true })
  assert.equal(silent.title, 'Record without sound?')
  assert.equal(silent.confirm, 'Start recording')
  assert.equal(silent.body, 'No microphone or system audio is on, so this recording will have no sound. An export is still running. It uses the same encoder, so the recording may fall behind.')
  const continued = startPrompt({ ...check, previous: { name: 'Intro' }, silent: true })
  assert.equal(continued.title, 'Continue recording?')
  assert.equal(continued.confirm, 'Continue recording')
  assert.ok(continued.body.startsWith('The new footage will follow “Intro” in a longer copy.'))
  assert.equal(startPrompt({ ...check, exporting: true }).title, 'Record during an export?')
})

test('recording a display says how to stop and whether the window shows', () => {
  const keys = startPrompt({ ...check, display: true })
  assert.equal(keys.title, 'Record your display?')
  assert.ok(keys.body.startsWith('MiniVidCut minimizes while your display is recorded. From any app, Ctrl + Shift + F9 stops and saves'))
  assert.ok(startPrompt({ ...check, display: true, minimize: false }).body.startsWith('MiniVidCut stays open but is left out of the recording.'))
  assert.ok(startPrompt({ ...check, display: true, minimize: false, shield: false }).body.startsWith('MiniVidCut stays open and will be visible in the recording.'))
  const noKeys = { ...check, display: true, globalKeys: false }
  assert.equal(startPrompt(noKeys).body, 'Use Stop & save in MiniVidCut to end the recording. MiniVidCut is excluded. Notifications will be recorded.')
  assert.ok(startPrompt({ ...noKeys, screenControls: false }).body.includes('The app window may appear in the recording.'))
})

test('turning off the last destination that is sending ends the stream', () => {
  const live = (on, destinations) => ({ on, destinations })
  const sending = { on: true, state: 'live' }
  const failed = { on: true, state: 'failed' }
  assert.equal(endsStream(live(true, [sending, failed]), false), true)
  assert.equal(endsStream(live(true, [sending, sending]), false), false)
  assert.equal(endsStream(live(true, [sending]), true), false)
  assert.equal(endsStream(live(false, [sending]), false), false)
})

test('a problem is described by its message', () => {
  assert.equal(reason(new Error('busy')), 'busy')
  assert.equal(reason('no camera'), 'no camera')
})

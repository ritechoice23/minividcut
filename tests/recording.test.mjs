import assert from 'node:assert/strict'
import test from 'node:test'
import { isPicture, isScreen } from '../src/recording/types.ts'
import * as layout from '../src/recording/layout.ts'
import * as listbox from '../src/ui/listbox.ts'
import * as figure from '../src/ui/figure.ts'
import * as studio from '../src/recording/studio.ts'
import { canRecord, workspaceTabs, unavailable } from '../src/workspace.ts'

const none = () => false
const inside = rect => rect.x >= -1e-9 && rect.y >= -1e-9 && rect.x + rect.w <= 1 + 1e-9 && rect.y + rect.h <= 1 + 1e-9
const overlap = (a, b) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)

test('a phone camera is a picture in every landscape and portrait arrangement', () => {
  assert.ok(isPicture('phone'))
  assert.equal(isScreen('phone'), false)
  for (const portrait of [false, true]) for (const { id } of layout.PRESETS) {
    const scene = { ...layout.emptyArrangement(), preset: id, order: ['phone', 'camera'] }
    const phone = layout.arrange(scene, portrait, none).find(tile => tile.source === 'phone')
    assert.ok(phone && inside(phone.rect), id)
  }
})

test('every preset fits one to four sources in both orientations', () => {
  for (const { id } of layout.PRESETS) for (const portrait of [false, true]) for (let count = 0; count <= 6; count++) {
    const rects = layout.presetRects(id, count, portrait)
    assert.equal(rects.length, Math.min(count, layout.capacity(id)))
    assert.ok(rects.every(inside), `${id} ${count} ${portrait}`)
    if (id !== 'pip') rects.forEach((rect, i) => rects.slice(i + 1).forEach(other => assert.ok(!overlap(rect, other), `${id} ${count}`)))
    else rects.slice(1).forEach((rect, i) => rects.slice(i + 2).forEach(other => assert.ok(!overlap(rect, other))))
  }
})

test('presets keep the spacing of the approved design', () => {
  const [left, right] = layout.presetRects('side', 2, false)
  near(left.w, right.w)
  near((right.x - left.w) * 1920, 8)
  const [top, bottom] = layout.presetRects('stacked', 2, true)
  near((bottom.y - top.h) * 1920, 8)
  for (const portrait of [false, true]) {
    const inset = layout.presetRects('pip', 2, portrait)[1]
    const size = layout.frameSize(portrait)
    near(inset.w * size.w, inset.h * size.h)
    near((1 - inset.x - inset.w) * size.w, (1 - inset.y - inset.h) * size.h)
  }
})

test('adding sources picks a fitting layout and a screen leads', () => {
  let scene = layout.include(layout.emptyArrangement(), 'host', false, none)
  assert.equal(scene.preset, 'solo')
  scene = layout.include(scene, 'guest', false, none)
  assert.deepEqual([scene.preset, scene.order], ['side', ['host', 'guest']])
  assert.equal(layout.include(layout.include(layout.emptyArrangement(), 'a', true, none), 'b', true, none).preset, 'stacked')
  const screen = id => id === 'slides'
  const shared = layout.include(layout.include(layout.emptyArrangement(), 'host', false, screen), 'slides', false, screen)
  const tiles = layout.arrange(shared, false, screen)
  assert.deepEqual(tiles.map(tile => [tile.source, tile.fit, tile.circle, tile.border]), [['slides', true, false, false], ['host', false, true, true]])
})

test('swapping trades places and keeps each source\'s own crop', () => {
  let scene = { ...layout.emptyArrangement(), preset: 'side', order: ['a', 'b'] }
  scene = layout.reframe(scene, 'a', { zoom: 2, mirror: true }, false)
  scene = layout.swap(scene)
  const tiles = layout.arrange(scene, false, none)
  assert.deepEqual(tiles.map(tile => [tile.source, tile.zoom]), [['b', 1], ['a', 2]])
  const manual = layout.swap({ ...scene, manual: tiles })
  assert.deepEqual(manual.manual.map(tile => [tile.source, tile.zoom, tile.rect.x]), [['a', 2, tiles[0].rect.x], ['b', 1, tiles[1].rect.x]])
  assert.deepEqual(layout.swap({ ...scene, preset: 'solo' }).order, ['a', 'b'])
})

test('one source is shown alone and the layout comes back as it was', () => {
  const scene = { ...layout.emptyArrangement(), preset: 'spotlight', order: ['a', 'b', 'c'], framing: { b: { ...layout.defaultFraming(false), zoom: 2 } } }
  const alone = layout.cut(scene, 'b')
  assert.deepEqual(layout.arrange(alone, false, none).map(tile => [tile.source, tile.rect, tile.zoom]), [['b', layout.FULL, 2]])
  // Going straight from one to another still leaves the same layout underneath.
  assert.deepEqual(layout.whole(layout.cut(alone, 'c')), scene)
  assert.equal(layout.whole(scene), scene)
  // Places set by hand survive as well.
  const manual = { ...scene, manual: layout.arrange(scene, false, none) }
  assert.equal(layout.arrange(layout.cut(manual, 'c'), false, none).length, 1)
  assert.deepEqual(layout.whole(layout.cut(manual, 'c')), manual)
})

test('in Solo, choosing a source changes who Solo shows', () => {
  const solo = { ...layout.emptyArrangement(), order: ['a', 'b', 'c'] }
  const next = layout.cut(solo, 'c')
  assert.deepEqual([next.order, next.alone], [['c', 'a', 'b'], undefined])
  assert.equal(layout.cut(next, 'c'), next)
  // The one on screen stays on screen when the layout changes to Solo.
  const from = layout.withPreset(layout.cut({ ...solo, preset: 'spotlight' }, 'b'), 'solo')
  assert.deepEqual([from.preset, from.order[0], from.alone], ['solo', 'b', undefined])
  assert.deepEqual(layout.withPreset(layout.cut({ ...solo, preset: 'grid' }, 'b'), 'spotlight').order, ['a', 'b', 'c'])
})

test('swapping goes round every source when one fills the frame', () => {
  const order = ['a', 'b', 'c']
  for (const start of [{ ...layout.emptyArrangement(), order }, layout.cut({ ...layout.emptyArrangement(), preset: 'spotlight', order }, 'a')]) {
    const seen = []
    for (let scene = start, turn = 0; turn < 4; turn++, scene = layout.swap(scene)) seen.push(layout.arrange(scene, false, none)[0].source)
    assert.deepEqual(seen, ['a', 'b', 'c', 'a'])
  }
})

test('a source shown alone that leaves brings the layout back, and a new one does not interrupt it', () => {
  const alone = layout.cut({ ...layout.emptyArrangement(), preset: 'grid', order: ['a', 'b'] }, 'b')
  const shown = scene => layout.arrange(scene, false, none).map(tile => tile.source)
  assert.deepEqual(shown(layout.exclude(alone, 'b')), ['a'])
  assert.deepEqual(shown(layout.exclude(alone, 'a')), ['b'])
  assert.deepEqual(shown(layout.prune(alone, id => id === 'a')), ['a'])
  assert.deepEqual(shown(layout.include(alone, 'c', false, none)), ['b'])
  // One that the layout hides can be shown for a moment, and is hidden again afterwards.
  const hidden = layout.cut(layout.exclude(layout.whole(alone), 'b'), 'b')
  assert.deepEqual([shown(hidden), shown(layout.whole(hidden))], [['b'], ['a']])
  assert.deepEqual(shown(layout.prune(hidden, id => id === 'a')), ['a'])
})

test('a hidden or missing source leaves the frame', () => {
  const scene = { ...layout.emptyArrangement(), preset: 'grid', order: ['a', 'b', 'c'] }
  assert.deepEqual(layout.exclude(scene, 'b').order, ['a', 'c'])
  assert.deepEqual(layout.prune(scene, id => id === 'c').order, ['c'])
  assert.equal(layout.prune(scene, () => true), scene)
  assert.equal(layout.promote({ ...scene, preset: 'solo' }, 'c').order[0], 'c')
})

test('dragging keeps pictures inside, large enough and round', () => {
  const start = { x: .5, y: .5, w: .2, h: .3 }
  for (const handle of ['move', 'nw', 'ne', 'sw', 'se']) for (const [dx, dy] of [[5, 5], [-5, -5], [5, -5], [.03, -.04]]) for (const round of [false, true]) {
    const rect = layout.drag(start, handle, dx, dy, false, round && handle !== 'move')
    assert.ok(inside(rect) && rect.w >= .03 && rect.h >= .05, `${handle} ${dx} ${dy} ${JSON.stringify(rect)}`)
    if (round && handle !== 'move') near(rect.w * 1920, rect.h * 1080)
  }
  const grown = layout.drag(start, 'nw', -.1, -.1, false, false)
  near(grown.x + grown.w, .7)
  near(grown.y + grown.h, .8)
})

test('moved pictures snap to the centre and to neighbours', () => {
  const centred = layout.snap({ x: .395, y: .23, w: .2, h: .3 }, [], false)
  near(centred.rect.x, .4)
  assert.deepEqual(centred.guides, [{ axis: 'x', at: .5 }])
  near(layout.snap({ x: .505, y: .23, w: .2, h: .3 }, [{ x: .1, y: .1, w: .4, h: .1 }], false).rect.x, .5)
  assert.deepEqual(layout.snap({ x: .33, y: .23, w: .2, h: .3 }, [], false).guides, [])
})

test('layers and shapes change one picture at a time', () => {
  const tiles = ['a', 'b', 'c'].map(source => ({ source, rect: { x: 0, y: 0, w: .5, h: .5 } }))
  assert.deepEqual(layout.reorder(tiles, 'a', true).map(tile => tile.source), ['b', 'a', 'c'])
  assert.equal(layout.reorder(tiles, 'c', true), tiles)
  const round = layout.rounded(tiles[0], true, false)
  near(round.rect.w * 1920, round.rect.h * 1080)
})

test('labels, sizes and times read as in the design', () => {
  const high = { resolution: 1080, fps: 30, quality: 'high' }
  assert.equal(studio.megabits(high), 12)
  assert.equal(studio.hourlySize(high), '5.5 GB / hr')
  assert.equal(studio.clockLabel(768.9), '00:12:48')
  assert.equal(studio.bytesLabel(1_160_000_000), '1.16 GB')
  assert.equal(studio.bytesLabel(86_200_000_000), '86.2 GB')
  assert.equal(studio.exposureLabel(.3), '+0.3 EV')
  assert.equal(studio.adjustmentLabel(-12), '−12')
  assert.equal(studio.levelLabel(-12.2), '−12 dB')
  assert.equal(Math.round(studio.meterFill(-12)), 74)
  assert.equal(studio.folderLabel('C:\\Users\\me\\Videos\\MiniVidCut'), 'Videos / MiniVidCut')
  const named = []
  for (const expected of ['Host camera', 'Guest camera', 'Camera 3']) {
    assert.equal(studio.nextLabel('camera', named), expected)
    named.push({ kind: 'camera', label: expected })
  }
})

test('damaged preferences fall back one by one', () => {
  assert.deepEqual(studio.readPreferences('{'), studio.DEFAULTS)
  assert.deepEqual(studio.readPreferences(JSON.stringify({ version: 9, fps: 60 })), studio.DEFAULTS)
  const read = studio.readPreferences(JSON.stringify({
    version: 1, name: ' ', fps: 25, container: 'mkv', countdown: 99, presets: { landscape: 'grid', portrait: 'cube' },
    looks: { good: { ...studio.NEUTRAL, exposure: 1 }, bad: { exposure: 9 } }, gains: { mic: 3, loud: 99 },
  }))
  assert.deepEqual([read.name, read.fps, read.container, read.countdown], ['', 30, 'mkv', 3])
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1, name: 'Recording' })).name, '', 'the old default counts as no name')
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1, name: 'Interview' })).name, 'Interview')
  assert.deepEqual(read.presets, { landscape: 'grid', portrait: 'stacked' })
  assert.deepEqual([Object.keys(read.looks), Object.keys(read.gains)], [['good'], ['mic']])
})

test('the status line names the most urgent problem', () => {
  const source = { id: 'a', kind: 'camera', label: 'Host camera', status: 'live', failure: null }
  const session = { phase: 'recording', sources: [source], progress: { secondsLeft: 9000, frames: 900, late: 0, paused: null } }
  assert.equal(studio.health(session, ['a']).text, 'Saving locally')
  assert.match(studio.health({ ...session, sources: [{ ...source, status: 'lost' }] }, ['a']).text, /Host camera is disconnected/)
  assert.equal(studio.health({ ...session, sources: [{ ...source, status: 'lost' }] }, []).tone, 'good')
  assert.match(studio.health({ ...session, progress: { ...session.progress, secondsLeft: 200 } }, ['a']).text, /Disk almost full/)
  assert.match(studio.health({ ...session, progress: { ...session.progress, late: 90 } }, ['a']).text, /falling behind/)
  assert.equal(studio.health({ ...session, phase: 'setup' }, ['a']).text, 'Ready to record')
  assert.match(studio.health({ ...session, phase: 'finalizing' }, ['a']).text, /Saving/)
  assert.match(studio.health({ ...session, phase: 'finalizing', canceling: true }, ['a']).text, /Canceling/)
})

test('Record joins the other tabs only where recording works', () => {
  const none = { camera: false, microphone: false, screen: false, systemAudio: false, monitoring: false, phone: false, globalKeys: false }
  assert.deepEqual(workspaceTabs(none), ['projects', 'clips', 'edits'])
  assert.equal(canRecord(none), false)
  assert.equal(canRecord(undefined), false)
  assert.deepEqual(workspaceTabs(undefined), ['projects', 'clips', 'edits'])
  assert.equal(unavailable(none).length, 6)
  for (const source of ['phone', 'camera', 'screen']) {
    assert.deepEqual(workspaceTabs({ ...none, [source]: true }), ['projects', 'clips', 'edits', 'record'])
    assert.equal(canRecord({ ...none, [source]: true }), true)
  }
  // The microphone alone records nothing that can be watched.
  assert.deepEqual(workspaceTabs({ ...none, microphone: true }), ['projects', 'clips', 'edits'])
  const full = Object.fromEntries(Object.keys(none).map(key => [key, true]))
  assert.deepEqual(unavailable(full), [])
  assert.deepEqual(unavailable({ ...full, systemAudio: false }), ['System audio capture is unavailable on this system.'])
})

test('a region keeps its shape and never leaves the source', () => {
  const start = { x: .2, y: .2, w: .4, h: .4 }
  for (const edge of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) for (const shape of [null, 1, .3, 2.5]) for (const by of [-2, -.1, .05, 2]) {
    const rect = layout.stretch(shape ? layout.shaped(start, shape) : start, edge, by, -by, shape)
    assert.ok(inside(rect) && rect.w > .005 && rect.h > .005, `${edge} ${shape} ${by} ${JSON.stringify(rect)}`)
    if (shape) near(rect.w / rect.h, shape)
  }
  assert.deepEqual(layout.stretch(start, 'e', .1, .3, null), { x: .2, y: .2, w: .5, h: .4 })
  const wide = layout.shaped(layout.FULL, 9 / 16 * 9 / 16)
  near(wide.h, 1)
  near(wide.x, (1 - wide.w) / 2)
  assert.ok(layout.isFull(layout.FULL) && !layout.isFull(start))
})

test('expanding a picture puts it behind the others', () => {
  const tile = source => ({ source, rect: { x: .5, y: .5, w: .2, h: .2 }, ...layout.defaultFraming(false), circle: true, border: true })
  const [back, front] = layout.expand([tile('a'), tile('b')], 'b')
  assert.deepEqual([back.source, back.rect, back.circle, front.source], ['b', layout.FULL, false, 'a'])
})

test('faders reach silence, rest at 0 dB and come back to the same place', () => {
  near(studio.faderGain(0), -60)
  near(studio.faderGain(.75), 0)
  near(studio.faderGain(1), 12)
  // An input's fader reaches +24 dB, and a boost steps 0 → 10 → 20 → back to none.
  near(studio.faderGain(1, studio.INPUT_TOP), 24)
  near(studio.faderGain(.75, studio.INPUT_TOP), 0)
  near(studio.faderPlace(24, studio.INPUT_TOP), 1)
  near(studio.faderPlace(60, studio.INPUT_TOP), 1)
  for (let place = 0; place <= 1; place += .05) near(studio.faderPlace(studio.faderGain(place, 24), 24), place)
  assert.deepEqual([0, 10, 20].map(studio.nextBoost), [10, 20, 0])
  assert.equal(studio.totalGain({ gain: 6, boost: 20 }), 26)
  for (let place = 0; place <= 1; place += .05) near(studio.faderPlace(studio.faderGain(place)), place)
  assert.deepEqual([studio.gainLabel(-60), studio.gainLabel(-6.2), studio.gainLabel(3)], ['−∞ dB', '−6 dB', '+3 dB'])
})

test('moments become clips that stay inside the recording', () => {
  const clips = studio.momentClips([4, 100, 118], 120)
  assert.deepEqual(clips.map(clip => [clip.start, clip.end, clip.title]), [[0, 9, 'Moment 1'], [75, 105, 'Moment 2'], [93, 120, 'Moment 3']])
  assert.deepEqual(studio.momentClips([0.01], 0.02), [])
})

test('corrections saved by an earlier version still load', () => {
  const old = { exposure: 1, brightness: 2, contrast: 0, warmth: 0, saturation: 0 }
  const read = look => studio.readPreferences(JSON.stringify({ version: 1, looks: { a: look } })).looks.a
  assert.deepEqual(read(old), { ...studio.NEUTRAL, ...old })
  assert.equal(read({ ...old, tint: 90 }), undefined)
  assert.equal(read({ ...old, balance: [[2, 0], [0, 0], [0, 0]] }), undefined)
  const { shield, minimize, master, clean } = studio.readPreferences('{"version":1}')
  assert.deepEqual([shield, minimize, master, clean], [true, true, 0, []])
  assert.ok(studio.LOOKS.every(({ look }) => look.balance.every(([x, y]) => Math.hypot(x, y) <= 1)))
})

test('monitoring picks the output and is heard live unless a delay is set', () => {
  const outputs = [{ id: 'desk', name: 'Speakers', wireless: false, default: true }, { id: 'buds', name: 'Headphones', wireless: true, default: false }]
  const on = (monitorDevice, hearDelays = {}) => studio.listening(outputs, { monitorDevice, hearDelays })
  assert.deepEqual([on('').output.id, on('').delay], ['desk', 0])
  assert.deepEqual([on('buds').device, on('buds').delay, on('buds').wireless], ['buds', 0, true])
  // Unplugged headphones leave the Windows default, with the delay of that one.
  assert.deepEqual([on('gone', { gone: 300 }).device, on('gone', { gone: 300 }).delay], ['', 0])
  assert.equal(studio.listening([], studio.DEFAULTS).output, undefined)
  const system = [{ kind: 'system', muted: false }]
  assert.deepEqual([studio.wouldEcho(system, on('')), studio.wouldEcho(system, on('desk')), studio.wouldEcho(system, on('buds'))], [true, true, false])
  assert.equal(studio.wouldEcho([{ kind: 'system', muted: true }], on('')), false)
  // A delay someone set is kept however large. One that used to hold the preview back is
  // left behind, or it would make people hear themselves late.
  const read = studio.readPreferences(JSON.stringify({ version: 1, monitorDevice: 4, monitorDelays: { old: 200 }, hearDelays: { a: 120, b: -1, c: 9000, d: 'x' }, unheard: ['mic', 3] }))
  assert.deepEqual([read.monitorDevice, read.hearDelays, read.unheard], ['', { a: 120, c: 9000 }, ['mic']])
  assert.equal(on('buds', { buds: 2400 }).delay, 2400)
  // Microphones that take the room's echo off themselves are remembered by device.
  assert.deepEqual(studio.readPreferences(JSON.stringify({ version: 1 })).cancel, [])
  assert.deepEqual(studio.readPreferences(JSON.stringify({ version: 1, cancel: ['mic-a', 7, 'mic-b'] })).cancel, ['mic-a', 'mic-b'])
  // Separate tracks are off unless they were turned on, and only a real yes counts.
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1 })).separateTracks, false)
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1, separateTracks: 'yes' })).separateTracks, false)
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1, separateTracks: true })).separateTracks, true)
  // The headphone level is kept apart from the recording's master, and bounded.
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1, monitorLevel: -12.5 })).monitorLevel, -12.5)
  assert.equal(studio.readPreferences(JSON.stringify({ version: 1, monitorLevel: -80 })).monitorLevel, 0)
})

test('a typed number is read, bounded only where there is a bound', () => {
  assert.equal(figure.readFigure('200 ms'), 200)
  assert.equal(figure.readFigure('1,5×'), 1.5)
  assert.equal(figure.readFigure('-12'), -12)
  assert.equal(figure.readFigure('   '), null)
  assert.equal(figure.readFigure('ms'), null)
  // Zoom has real ends and is held inside them.
  assert.equal(figure.clampFigure(9, { min: 1, max: 4, decimals: 1 }), 4)
  assert.equal(figure.clampFigure(0.2, { min: 1, max: 4, decimals: 1 }), 1)
  // The headphone delay has a floor and no ceiling at all.
  assert.equal(figure.clampFigure(5000, { min: 0 }), 5000)
  assert.equal(figure.clampFigure(-40, { min: 0 }), 0)
  // Stepping rounds away float dust, and Shift moves ten times as far.
  assert.equal(figure.stepFigure(1.2, 1, 0.1, false, { min: 1, max: 4, decimals: 1 }), 1.3)
  assert.equal(figure.stepFigure(200, 1, 10, true, { min: 0 }), 300)
  assert.equal(figure.stepFigure(0, -1, 10, false, { min: 0 }), 0)
  // The slider always has room past what is set, so a delay can be dragged without end.
  assert.equal(figure.sliderReach(600, 200), 600)
  assert.equal(figure.sliderReach(600, 600), 1200)
  assert.equal(figure.sliderReach(600, 905), 1200)
  assert.equal(figure.sliderReach(600, 5000), 9600)
})

test('the drop-down can be worked without a mouse', () => {
  const names = ['Off', '3s', '5s']
  // Up and Down stop at the ends instead of wrapping, as a native list does.
  assert.equal(listbox.nextActive('ArrowDown', 0, 3), 1)
  assert.equal(listbox.nextActive('ArrowDown', 2, 3), 2)
  assert.equal(listbox.nextActive('ArrowUp', 0, 3), 0)
  assert.deepEqual([listbox.nextActive('Home', 2, 3), listbox.nextActive('End', 0, 3)], [0, 2])
  assert.equal(listbox.nextActive('End', 0, 0), 0)
  assert.equal(listbox.nextActive('a', 1, 3), null)
  // Typing a name, and the same letter again moving on to the next match.
  assert.equal(listbox.matching(names, 'o', -1), 0)
  assert.equal(listbox.matching(names, '5', 0), 2)
  assert.equal(listbox.matching(['Mic 1', 'Mic 2'], 'm', 0), 1)
  assert.equal(listbox.matching(['Mic 1', 'Mic 2'], 'm', 1), 0)
  assert.equal(listbox.matching(names, 'zz', 0), -1)
  assert.equal(listbox.matching(names, '', 0), -1)
  // Letters start a name, a shortcut key never does, and a pause starts a new word.
  assert.ok(listbox.isTyping('m', false))
  assert.ok(!listbox.isTyping('m', true))
  assert.ok(!listbox.isTyping('ArrowDown', false) && !listbox.isTyping(' ', false))
  assert.equal(listbox.typedText({ text: 'mi', at: 1000 }, 'C', 1300).text, 'mic')
  assert.equal(listbox.typedText({ text: 'mi', at: 1000 }, 'C', 9000).text, 'c')
})

test('the drop-down list stays on screen', () => {
  const view = { width: 1280, height: 800 }
  const box = (top, height = 35) => ({ left: 40, top, bottom: top + height, width: 200 })
  // Room below, so it opens downwards from the bottom of the button.
  const below = listbox.listPlace(box(100), 4, view)
  assert.equal(below.up, false)
  assert.equal(below.offset, 141)
  assert.ok(below.maxHeight <= view.height - 135 - 12)
  // Near the bottom of a window it opens upwards instead.
  const above = listbox.listPlace(box(700), 6, view)
  assert.equal(above.up, true)
  assert.equal(above.offset, 800 - 700 + 6)
  // A long list is capped, and two rows always fit even in a short window.
  assert.equal(listbox.listPlace(box(20), 40, view).maxHeight, listbox.LIST_LIMIT)
  assert.equal(listbox.listPlace(box(10), 4, { width: 1280, height: 60 }).maxHeight, listbox.ROW * 2)
  // A button at the right edge pulls its list back inside.
  const edge = listbox.listPlace({ left: 1200, top: 100, bottom: 135, width: 200 }, 3, view)
  assert.ok(edge.left + edge.maxWidth <= view.width)
  assert.equal(listbox.listPlace(box(100), 3, { width: 180, height: 800 }).left, 12)
})

test('what a tile shows of its source, and what is left to move', () => {
  const tile = (change = {}) => ({ rect: { x: 0, y: 0, w: 1, h: 1 }, crop: layout.FULL, zoom: 1, fit: false, panX: .5, panY: .5, ...change })
  const wide = { width: 1920, height: 1080 }
  // A 16:9 camera filling a 16:9 frame shows all of itself, so there is nothing to move.
  const whole = layout.framingSlack(tile(), wide, false)
  near(whole.seenX, 1)
  near(whole.seenY, 1)
  assert.equal(layout.canPan(whole), false)
  // Zooming twice shows half of each side.
  const zoomed = layout.framingSlack(tile({ zoom: 2 }), wide, false)
  near(zoomed.seenX, .5)
  near(zoomed.seenY, .5)
  assert.equal(layout.canPan(zoomed), true)
  // A 16:9 camera filling a 9:16 portrait frame keeps its height and loses its sides.
  const portrait = layout.framingSlack(tile(), wide, true)
  near(portrait.seenY, 1)
  near(portrait.seenX, (1080 * (1080 / 1920)) / 1920)
  assert.equal(layout.canPan(portrait), true)
  // Fit keeps the whole picture and draws it smaller, so there is still nothing to move.
  const fitted = layout.framingSlack(tile({ fit: true }), wide, true)
  near(fitted.seenX, 1)
  near(fitted.drawnH, 1080 * (1080 / 1920) / 1920)
  assert.equal(layout.canPan(fitted), false)
  // Fit with zoom crops in again, and then there is.
  assert.equal(layout.canPan(layout.framingSlack(tile({ fit: true, zoom: 1.5 }), wide, true)), true)
  // A source that has not delivered a picture yet claims nothing.
  assert.equal(layout.canPan(layout.framingSlack(tile({ zoom: 3 }), { width: 0, height: 0 }, false)), false)
})

test('dragging a picture moves it with the pointer and stops at its edges', () => {
  const tile = { rect: { x: 0, y: 0, w: 1, h: 1 }, crop: layout.FULL, zoom: 2, fit: false, panX: .5, panY: .5 }
  const wide = { width: 1920, height: 1080 }
  const slack = layout.framingSlack(tile, wide, false)
  // Half the visible width is seen, so dragging a quarter of the frame right moves the
  // window a quarter of a frame left: a quarter of the visible half, over a half of slack.
  const right = layout.panBy(tile, slack, .25, 0)
  near(right.panX, .5 - .25)
  near(right.panY, .5)
  // Dragging the other way goes back the same distance.
  near(layout.panBy(tile, slack, -.25, 0).panX, .75)
  // A drag across everything that can move lands exactly on the edge, and no further.
  near(layout.panBy(tile, slack, .5, 0).panX, 0)
  near(layout.panBy(tile, slack, 5, 0).panX, 0)
  near(layout.panBy(tile, slack, -5, 0).panX, 1)
  // With nothing to move, nothing moves.
  const still = layout.framingSlack({ ...tile, zoom: 1 }, wide, false)
  assert.deepEqual(layout.panBy(tile, still, .3, .3), { panX: .5, panY: .5 })
})

test('colour wheels say which way they point', () => {
  assert.equal(studio.balanceLabel([0, 0]), 'Neutral')
  assert.equal(studio.balanceLabel([0, .5]), 'Red 50%')
  assert.equal(studio.balanceLabel([.4, 0]), 'Blue 40%')
  assert.equal(studio.balanceLabel([-.3, -.3]), 'Green 42%')
})

test('UHD presets persist and use the encoder bitrate scale', () => {
  for (const [resolution, bitrate] of [[2160, 48], [4320, 144]]) {
    const preferences = studio.readPreferences(JSON.stringify({ ...studio.DEFAULTS, resolution }))
    assert.equal(preferences.resolution, resolution)
    assert.equal(studio.megabits(preferences), bitrate)
  }
})

test('area draws reach the actual edges in both directions', () => {
  for (const [a, b] of [[0, 1], [1, 0]]) {
    const area = layout.drawRegion(a, a, b, b, null)
    assert.deepEqual(area, layout.FULL)
    const box = layout.drawRegion(a, b, .75, .25, null)
    assert.equal(box.x, Math.min(a, .75))
    assert.equal(box.y, Math.min(b, .25))
    assert.ok(inside(box))
  }
})

test('adding an area installs its crop before it can be displayed in either orientation', () => {
  const crop = { x: .15, y: .1, w: .35, h: .4 }
  for (const portrait of [true, false]) {
    const scene = layout.includeArea(layout.emptyArrangement(), 'display', portrait, () => true, crop)
    assert.deepEqual(layout.arrange(scene, portrait, () => true)[0].crop, crop)
    const hidden = layout.exclude(scene, 'display')
    assert.deepEqual(layout.arrange(layout.include(hidden, 'display', portrait, () => true), portrait, () => true)[0].crop, crop)
  }
})

test('looks someone saved come back, and damaged ones are dropped', () => {
  const good = { ...studio.NEUTRAL, contrast: 9 }
  const read = studio.readPreferences(JSON.stringify({ version: 1, saved: [
    { id: 'a', label: ' Studio ', look: good }, { id: 'a', label: 'Same id', look: good },
    { id: 'b', label: 'Too far', look: { ...good, contrast: 99 } }, { id: 'c', label: '  ', look: good }, { id: 4, label: 'No id', look: good },
  ] })).saved
  assert.deepEqual(read.map(item => [item.id, item.label]), [['a', 'Studio']])
  assert.deepEqual(studio.readPreferences(null).saved, [])
})

test('finishing shows no estimate until there is a second of video to encode', async () => {
  const { finishingEstimate } = await import('../src/recording/studio.ts')
  assert.deepEqual(finishingEstimate(0, 0, 30), { known: false })
  assert.deepEqual(finishingEstimate(12, 10, 30), { known: false })
  assert.deepEqual(finishingEstimate(90, 45, 30), { known: true, percent: 50, left: 1.5 })
  assert.deepEqual(finishingEstimate(90, 0, 30), { known: true, percent: 99, left: 0 })
  assert.deepEqual(finishingEstimate(90, 5, 0), { known: false })
})

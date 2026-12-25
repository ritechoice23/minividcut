import test from 'node:test'
import assert from 'node:assert/strict'
import { addMedia, addText, addTrack, deleteItem, findItem, newEdit, parseEdit, placeMedia, rippleDelete, serializeEdit, splitAt } from '../src/edit-doc.ts'
import { bezierEase, laterCurve, pace, PACES } from '../src/edit-ease.ts'
import { valueAt } from '../src/edit-keys.ts'
import { kindsOf, moveTimes, newMove, parseMoves, partsOf, PHASES, shiftAt, STILL } from '../src/edit-moves.ts'
import { parsePath, pathAt } from '../src/edit-path.ts'
import { bakeMove, partCount, partShift, placePatch, poseAt, provideMoves, readSavedMove, saveMove, shownAt, stretchMove } from '../src/edit-motion.ts'
import * as motion from '../src/edit-motion.ts'
import { properties } from '../src/edit-properties.ts'
import { setProps } from '../src/edit-render.ts'
import { duplicateItems, resizeItem, trimAt } from '../src/edit-precision.ts'
import { runAction } from '../src/edit-actions.ts'
import { commitStep } from '../src/edit-history.ts'

const near = (a, b, by = 0.01, why) => assert.ok(Math.abs(a - b) <= by, `${why ?? ''} ${a} is not ${b}`)
/** A ten second clip with a title over it from 2 to 6 seconds. */
function sample(words = 'Hello big world') {
  const empty = newEdit({ id: 'mo', name: 'Motion', now: 1 })
  const media = addMedia(empty, { kind: 'video', name: 'Reel', path: 'reel.mp4', width: 1920, height: 1080, duration: 20 })
  const placed = placeMedia(media.doc, media.id, { track: 't1', start: 0 })
  const text = addText(placed.doc, { track: 't1', start: 2 }, words, 4)
  return { doc: text.doc, title: text.id, clip: placed.id }
}
const run = (doc, id, args, time = 0, selection = []) => runAction(id, { doc, time, selection }, args).doc
const pose = (doc, id, time) => poseAt(doc, findItem(doc, id), time)

test('keyframes of older edits are split by property and show the same at every moment', () => {
  const a = { at: 0, x: -30, y: 5, scale: 100, rotation: 0, opacity: 0, curve: [0.42, 0, 0.58, 1] }
  const b = { at: 2, x: 30, y: 5, scale: 100, rotation: 90, opacity: 100 }
  const c = { at: 3, x: 10, y: 5, scale: 100, rotation: 90, opacity: 50 }
  for (const easing of [undefined, 'Smooth', 'Hold']) {
    const p = properties({ x: 70, y: 1, motion: [a, b, c], ...(easing ? { easing } : {}) })
    assert.deepEqual(Object.keys(p.keys), ['x', 'rotation', 'opacity'])
    assert.equal(p.y, 5, 'what never changed is a plain setting')
    for (const at of [0, 0.4, 1, 1.9, 2.5, 3, 9]) {
      const [from, to] = at < 2 ? [a, b] : [b, c]
      const f = Math.min(1, (at - from.at) / (to.at - from.at))
      const t = at >= 3 ? 1 : from.curve ? bezierEase(from.curve, f) : easing === 'Hold' ? 0 : easing === 'Smooth' ? f * f * (3 - 2 * f) : f
      for (const name of ['x', 'rotation', 'opacity']) near(valueAt(p.keys[name], at, easing), from[name] + (to[name] - from[name]) * t, 1e-6, `${name} at ${at}`)
    }
  }
  assert.throws(() => properties({ motion: [{ at: -1 }] }), /Invalid keyframe/)
})

test('each property has its own timing, and colors blend', () => {
  let { doc, title } = sample()
  doc = setProps(doc, title, { keys: { opacity: [{ at: 0, v: 0 }, { at: 0.5, v: 100 }], x: [{ at: 0, v: -20 }, { at: 4, v: 20 }], color: [{ at: 0, v: '#000000' }, { at: 2, v: '#ff8000' }] } })
  const now = shownAt(doc, findItem(doc, title), 3).item.props
  assert.equal(now.opacity, 100)
  near(now.x, -10)
  assert.equal(now.color, '#804000')
  assert.deepEqual(parseEdit(serializeEdit(doc)).items, doc.items)
})

test('the rest of a curve goes on at the same pace after a cut', () => {
  const curve = [0.42, 0, 0.2, 1]
  const rest = laterCurve(curve, 0.3), done = bezierEase(curve, 0.3)
  for (const t of [0.35, 0.5, 0.8]) near(done + (1 - done) * bezierEase(rest, (t - 0.3) / 0.7), bezierEase(curve, t), 0.002)
  let { doc, title } = sample()
  doc = setProps(doc, title, { keys: { x: [{ at: 0, v: 0, curve }, { at: 4, v: 80 }] } })
  const cut = splitAt(doc, title, 3.5)
  const second = cut.items.find(item => item.start === 3.5 && item.kind === 'text')
  for (const time of [3.5, 4, 5, 5.9]) near(pose(cut, second.id, time).x, pose(doc, title, time).x, 0.2, `at ${time}`)
})

test('every move ends in place, begins away, and every pace reaches its end', () => {
  for (const name of PACES) { assert.equal(pace(name, 0), 0); assert.equal(pace(name, 1), 1); near(pace(name, 0.999), 1, 0.03, name) }
  for (const phase of PHASES) for (const kind of kindsOf(phase)) {
    const moves = { [phase]: newMove(phase, kind) }
    assert.deepEqual(parseMoves(moves), moves, kind)
    if (phase === 'loop') { assert.deepEqual(shiftAt(moves, 0, 4), STILL); continue }
    assert.equal(shiftAt(moves, 2, 4), STILL, `${kind} is in place in the middle`)
    const away = shiftAt(moves, phase === 'in' ? 0 : 4, 4)
    assert.ok(away.opacity === 0 || away.hidden === 1, `${phase} ${kind} is not seen when it is away`)
  }
  assert.equal(parseMoves({ in: { ...newMove('in', 'Fade'), length: 0 } }), undefined)
  assert.equal(parseMoves({ in: newMove('loop', 'Float') }), undefined)
})

test('a way of leaving stays at the end when the item changes length, and a cut does not play it twice', () => {
  let { doc, title } = sample()
  doc = run(doc, 'set-move', { item: title, when: 'arrive', move: 'Fade' })
  doc = run(doc, 'set-move', { item: title, when: 'leave', move: 'Fade' })
  assert.equal(pose(doc, title, 2).opacity, 0)
  near(pose(doc, title, 2.25).opacity, 50)
  assert.equal(pose(doc, title, 4).opacity, 100)
  near(pose(doc, title, 5.75).opacity, 50)
  const longer = resizeItem(doc, title, 'out', 8)
  assert.equal(pose(longer, title, 5.75).opacity, 100)
  near(pose(longer, title, 7.75).opacity, 50)
  const cut = splitAt(doc, title, 4)
  const [first, second] = cut.items.filter(item => item.kind === 'text')
  assert.deepEqual([Object.keys(first.props.moves), Object.keys(second.props.moves)], [['in'], ['out']])
  assert.equal(pose(cut, first.id, 3.99).opacity, 100)
  assert.equal(pose(cut, second.id, 4).opacity, 100)
  const gap = rippleDelete(doc, { start: 3, end: 4 })
  near(pose(gap, title, 4.75).opacity, 50)
})

test('moves that are too long for the item are made to fit', () => {
  let { doc, title } = sample('A very long line of words that takes its time')
  doc = run(doc, 'set-move', { item: title, when: 'arrive', move: 'Rise', by: 'Letter', gap: 1 })
  const item = findItem(doc, title), last = partCount(item)('Letter') - 1
  assert.equal(partShift(item, item.length, 'Letter', last), STILL)
  assert.equal(partShift(item, 0, 'Letter', 0).opacity, 0)
  assert.ok(partShift(item, 1, 'Letter', 0).opacity > partShift(item, 1, 'Letter', 20).opacity)
})

test('text is split into lines, words and letters as they are seen', () => {
  assert.deepEqual(partsOf('Hi there\nyou', 'Word').map(part => [part.line, part.from, part.text]), [[0, 0, 'Hi'], [0, 3, 'there'], [1, 0, 'you']])
  assert.deepEqual(partsOf('é 👨‍👩‍👧!', 'Letter').map(part => part.text), ['é', '👨‍👩‍👧', '!'])
  assert.equal(partsOf('a\nb', 'Line').length, 2)
})

test('a move can be placed by the moment it is done, and set on beats', () => {
  let { doc, title } = sample()
  doc = run(doc, 'set-move', { item: title, when: 'arrive', move: 'Pop', at: 4 })
  assert.equal(pose(doc, title, 3).opacity, 0)
  assert.equal(pose(doc, title, 4.001).scale, 100)
  assert.ok(pose(doc, title, 3.7).scale < 100)
  assert.throws(() => run(doc, 'set-move', { item: title, when: 'arrive', at: 2.01 }), /Start the item earlier/)
  doc = run(doc, 'set-move', { item: title, when: 'loop', move: 'Pulse', beats: '1.0, 4.5 5.0' })
  assert.deepEqual(findItem(doc, title).props.moves.loop.beats, [2.5, 3])
  assert.ok(pose(doc, title, 4.51).scale > 110)
  near(pose(doc, title, 4.49).scale, 100)
  assert.throws(() => run(doc, 'set-move', { item: title, when: 'loop', beats: '90' }), /None of those beats/)
  assert.throws(() => run(doc, 'set-move', { item: title, when: 'leave', length: 2 }), /Choose which move/)
  assert.throws(() => run(doc, 'set-move', { item: title, when: 'arrive', move: 'Float' }), /There is no move/)
})

test('a move written as keyframes shows the same', () => {
  for (const [phase, when, kinds] of [['in', 'arrive', ['Fade', 'Rise', 'Zoom', 'Blur', 'Drop']], ['out', 'leave', ['Fade', 'Rise', 'Zoom', 'Blur']], ['loop', 'loop', ['Float', 'Sway', 'Pulse']]]) for (const kind of kinds) {
    const { doc, title } = sample()
    const moved = run(setProps(doc, title, { x: 12, rotation: 5 }), 'set-move', { item: title, when, move: kind })
    const baked = run(moved, 'move-to-keyframes', { item: title, when })
    assert.equal(findItem(baked, title).props.moves, undefined)
    assert.ok(findItem(baked, title).props.keys)
    for (const time of [2.05, 2.2, 2.4, 3, 5.5, 5.8, 5.95]) for (const name of ['x', 'y', 'scale', 'rotation']) near(pose(baked, title, time)[name], pose(moved, title, time)[name], kind === 'Drop' || phase === 'loop' ? 4 : 0.3, `${phase} ${kind} ${name} at ${time}`)
  }
  const { doc, title } = sample()
  assert.throws(() => run(run(doc, 'set-move', { item: title, when: 'arrive', move: 'Type' }), 'move-to-keyframes', { item: title, when: 'arrive' }), /letters, words or lines/)
})

test('a path passes through its points at an even speed', () => {
  const path = parsePath({ points: [[-50, 0], [0, -40], [50, 0]], start: 1, length: 2, pace: 'linear', turn: true })
  assert.deepEqual([pathAt(path, 0, 1).x, pathAt(path, 9, 1).x], [-50, 50])
  near(pathAt(path, 2, 1).x, 0, 0.5); near(pathAt(path, 2, 1).y, -40, 0.5)
  near(pathAt(path, 2, 1).angle, 0, 5)
  const steps = [1.2, 1.4, 1.6, 1.8].map(at => { const [a, b] = [pathAt(path, at, 1), pathAt(path, at + 0.1, 1)]; return Math.hypot(b.x - a.x, b.y - a.y) })
  assert.ok(Math.max(...steps) / Math.min(...steps) < 1.05)
  assert.equal(parsePath({ points: [[0, 0]], start: 0, length: 1, pace: 'linear' }), undefined)
  let { doc, title } = sample()
  doc = run(doc, 'set-path', { item: title, points: '-50,0; 0,-40; 50,0', at: 2, length: 4, pace: 'linear' })
  const cut = trimAt(doc, title, 3, 'in')
  near(pose(cut, title, 4).x, pose(doc, title, 4).x)
  assert.throws(() => run(doc, 'set-path', { item: title, points: '1,2' }), /2 to 20 points/)
})

test('what follows an item moves, turns and grows with it, also after a cut and in a copy', () => {
  let { doc, title, clip } = sample()
  doc = setProps(doc, title, { x: 10, y: 0 })
  doc = run(doc, 'follow', { item: title, leader: clip }, 2)
  const before = pose(doc, title, 3)
  near(before.x, 10); near(before.scale, 100)
  doc = setProps(doc, clip, { scale: 200, rotation: 90, x: 5 })
  const after = pose(doc, title, 3)
  near(after.x, 5); near(after.scale, 200); near(after.rotation, 90)
  near(after.y, 20 * (doc.format === 'landscape' ? 16 / 9 : 9 / 16))
  assert.throws(() => run(doc, 'follow', { item: clip, leader: title }, 3), /circle/)
  doc = setProps(doc, clip, { keys: { x: [{ at: 0, v: 0 }, { at: 10, v: 50 }] } })
  const cut = splitAt(doc, clip, 3)
  for (const time of [2.5, 3.5, 5]) near(pose(cut, title, time).x, pose(doc, title, time).x, 0.05, `after a cut, at ${time}`)
  assert.deepEqual(parseEdit(serializeEdit(cut)).items, cut.items)
  const gone = { ...doc, items: doc.items.filter(item => item.id !== clip) }
  near(pose(gone, title, 3).x, 10, 0.01, 'on its own again when what it followed is gone')
})

test('a group fades and moves as one, is copied as one, and comes apart again', () => {
  let { doc, title } = sample()
  const other = addText(doc, { track: 't1', start: 6 }, 'Second', 3)
  doc = run(other.doc, 'group', {}, 4, [title, other.id])
  const [a, b] = [findItem(doc, title), findItem(doc, other.id)]
  assert.ok(a.link && a.link === b.link)
  assert.equal(b.props.follow.item, title)
  doc = setProps(doc, title, { x: 30, opacity: 40 })
  near(pose(doc, other.id, 7).x, 30); near(pose(doc, other.id, 7).opacity, 40)
  const copied = duplicateItems(doc, [title])
  const copies = copied.items.filter(item => item.kind === 'text').slice(2)
  assert.equal(copies.length, 2)
  assert.equal(copies.find(item => item.text === 'Second').props.follow.item, copies.find(item => item.text !== 'Second').id)
  const apart = run(doc, 'group', {}, 4, [title, other.id])
  assert.equal(findItem(apart, other.id).props?.follow, undefined)
  assert.equal(findItem(apart, title).link, undefined)
})

test('dragging on the preview changes the keyframe, the path or the setting that decides the place', () => {
  let { doc, title, clip } = sample()
  const drag = (from, wanted, time) => setProps(from, title, placePatch(from, findItem(from, title), time, wanted))
  near(pose(drag(doc, { x: 20, y: -10 }, 3), title, 3).x, 20)
  const keyed = setProps(doc, title, { keys: { x: [{ at: 0, v: 0 }, { at: 4, v: 40 }] } })
  const moved = drag(keyed, { x: 33, y: 4 }, 3)
  near(pose(moved, title, 3).x, 33); assert.equal(findItem(moved, title).props.keys.x.length, 3); assert.equal(findItem(moved, title).props.y, 4)
  const followed = setProps(run(doc, 'follow', { item: title, leader: clip }, 2), clip, { scale: 200, rotation: 90 })
  const put = pose(drag(followed, { x: 15, y: 25 }, 3), title, 3)
  near(put.x, 15, 0.05); near(put.y, 25, 0.05)
  const onPath = run(doc, 'set-path', { item: title, points: '-20,0; 20,0', length: 2, at: 2 })
  near(pose(drag(onPath, { x: 0, y: 30 }, 6), title, 6).y, 30)
})

test('a saved move fits another item and comes to rest where that is', () => {
  let { doc, title, clip } = sample()
  doc = setProps(doc, title, { keys: { x: [{ at: 0, v: -80 }, { at: 2, v: 10 }] }, moves: { out: { ...newMove('out', 'Rise'), by: 'Word' } }, motionBlur: 50 })
  const saved = readSavedMove(JSON.parse(JSON.stringify(saveMove(findItem(doc, title), ' My move '))))
  assert.equal(saved.name, 'My move')
  assert.equal(readSavedMove({ ...saved, keys: { x: 'no' } }), null)
  provideMoves(() => [saved])
  const next = run(setProps(doc, clip, { x: 40 }), 'use-move', { item: clip, name: 'my MOVE' })
  near(pose(next, clip, 5).x, 40); near(pose(next, clip, 0).x, -50)
  assert.equal(findItem(next, clip).props.moves.out.by, undefined, 'a picture has no words')
  provideMoves(() => [])
  assert.throws(() => run(doc, 'use-move', { item: clip, name: 'x' }), /No moves have been saved/)
  assert.throws(() => saveMove(findItem(sample().doc, title), 'Empty'), /Nothing moves/)
})

test('speeding a clip up keeps its movement on the same pictures', () => {
  let { doc, clip } = sample()
  doc = setProps(doc, clip, { keys: { x: [{ at: 0, v: 0 }, { at: 8, v: 80 }] }, path: undefined })
  const fast = setProps(doc, clip, { rate: 2 })
  near(pose(fast, clip, 2).x, pose(doc, clip, 4).x)
})

test('clearing takes every kind of movement away', () => {
  let { doc, title } = sample()
  doc = run(doc, 'set-move', { item: title, when: 'loop', move: 'Float' })
  doc = run(doc, 'set-motion-blur', { item: title, amount: 50 })
  doc = run(doc, 'add-keyframe', { item: title, property: 'size', value: 80, at: 3 })
  doc = run(doc, 'clear-motion', { item: title })
  assert.deepEqual(findItem(doc, title).props, {})
  assert.throws(() => run(doc, 'clear-motion', { item: title }), /Nothing moves/)
})

test('dragging the bar of a move makes it take exactly that long, with every letter counted', () => {
  let { doc, title } = sample()
  doc = run(doc, 'set-move', { item: title, when: 'arrive', move: 'Rise', by: 'Letter' })
  for (const whole of [0.5, 2, 3]) {
    const item = findItem(setProps(doc, title, stretchMove(findItem(doc, title), 'in', whole)), title)
    near(moveTimes(item.props.moves, item.length, partCount(item)).in.length, whole, 0.02)
  }
})

/** The title, a second one on a track of its own that follows it, and music under both. */
function pair() {
  const { doc, title, clip } = sample()
  const layer = addTrack(doc)
  const tail = addText(layer.doc, { track: layer.id, start: 2 }, 'Tail', 4)
  const sound = addMedia(tail.doc, { kind: 'audio', name: 'Song', path: 'song.mp3', duration: 20 })
  const music = placeMedia(sound.doc, sound.id, { track: 't1', start: 0 })
  return { doc: music.doc, title, clip, tail: tail.id, track: layer.id, music: music.id }
}
const commit = (before, after) => { const step = commitStep({ past: [], future: [], run: null }, before, after); assert.ok(step?.doc, JSON.stringify(step)); return step.doc }
const same = (a, b, why) => { for (const name of ['x', 'y', 'scale', 'rotation']) near(a[name], b[name], 0.02, `${why} ${name}`) }

test('what is let go stays where it was brought: ungrouped, set free or left by a deleted leader', () => {
  const { doc, title, tail } = pair()
  for (const own of [{ x: 10, y: 5 }, { x: 10, keys: { scale: [{ at: 0, v: 50 }, { at: 4, v: 100 }] } }, { path: { points: [[-20, 0], [0, 10], [20, 0]], start: 0, length: 2, pace: 'linear' } }]) {
    const led = setProps(run(setProps(doc, tail, own), 'group', { items: `${title},${tail}` }, 3), title, { x: 20, y: 10, scale: 60, rotation: 30 })
    const was = pose(led, tail, 4.5)
    same(pose(run(led, 'group', { items: `${title},${tail}` }, 3), tail, 4.5), was, 'ungrouped')
    same(pose(run(led, 'follow', { item: tail, leader: 'none' }, 3), tail, 4.5), was, 'set free')
    const gone = commit(led, deleteItem(led, title))
    same(pose(gone, tail, 4.5), was, 'left')
    assert.equal(findItem(gone, tail).props.follow, undefined)
  }
})

test('a new item never leads what followed a deleted one, and pieces of a cut leader go on leading', () => {
  const { doc, title, tail, track } = pair()
  const led = run(doc, 'follow', { item: title, leader: tail }, 3)
  const again = addText(commit(led, deleteItem(led, tail)), { track, start: 2 }, 'New', 4)
  same(pose(setProps(again.doc, again.id, { x: -40 }), title, 4), pose(led, title, 4), 'unled')
  const broken = { ...led, items: led.items.filter(item => item.id !== tail) }
  assert.equal(findItem(parseEdit(serializeEdit(broken)), title).props?.follow, undefined, 'dropped on opening')
  const cut = splitAt(led, tail, 4)
  const rest = commit(cut, deleteItem(cut, tail))
  const heir = rest.items.find(item => item.text === 'Tail')
  assert.equal(findItem(rest, title).props.follow.item, heir.id)
  assert.equal(heir.props?.partOf, undefined)
  near(pose(setProps(rest, heir.id, { x: 30 }), title, 5).x, 30)
})

test('cutting off the beginning of a clip keeps the way it arrives', () => {
  const { doc, clip } = sample()
  const moving = run(doc, 'set-move', { item: clip, when: 'arrive', move: 'Slide' })
  assert.equal(findItem(rippleDelete(moving, { start: 0, end: 2 }), clip).props.moves.in.kind, 'Slide')
})

test('moves on beats stay on the music when the item or the music moves', () => {
  const { doc, title, music } = pair()
  const set = run(doc, 'set-move', { item: title, when: 'loop', move: 'Pulse', beats: '3,4,5' })
  const heard = (edit, id = title) => { const item = findItem(edit, id); return item.props.moves.loop.beats.map(beat => Math.round((beat + item.start) * 100) / 100) }
  const shift = (edit, id, by) => ({ ...edit, items: edit.items.map(item => item.id === id ? { ...item, start: item.start + by } : item) })
  const moved = commit(set, shift(set, title, 1))
  assert.deepEqual(heard(moved), [3, 4, 5])
  assert.deepEqual(heard(commit(moved, shift(moved, title, -1.5))), [3, 4, 5], 'moved back, none are lost')
  assert.deepEqual(heard(commit(set, shift(set, music, 0.5))), [3.5, 4.5, 5.5], 'the music moved')
  const copied = duplicateItems(set, [title])
  assert.deepEqual(heard(copied, copied.items.at(-1).id), [3, 4, 5])
  assert.deepEqual(heard(resizeItem(set, title, 'in', 1)), [3, 4, 5])
})

test('a group stays in view when its leader arrives later or leaves first', () => {
  let { doc, title } = sample()
  const other = addText(addTrack(doc).doc, { track: addTrack(doc).id, start: 1 }, 'Longer', 8)
  doc = run(other.doc, 'group', { items: `${title},${other.id}` }, 4)
  doc = run(doc, 'set-move', { item: title, when: 'arrive', move: 'Fade' })
  doc = run(doc, 'set-move', { item: title, when: 'leave', move: 'Slide' })
  const rest = pose(doc, other.id, 4)
  for (const time of [1, 2.1, 5.95, 6.5, 8.9]) assert.deepEqual(pose(doc, other.id, time), rest, `at ${time}`)
  // One that is on screen no longer than its leader still arrives and leaves with it.
  const same = resizeItem(resizeItem(doc, other.id, 'in', 2), other.id, 'out', 6)
  assert.equal(pose(same, other.id, 2).opacity, 0)
  assert.ok(Math.abs(pose(same, other.id, 5.95).x) > 20)
})

test('beats belong to the sound they came from, however long the others are, also at another speed', () => {
  let { doc, title, clip } = sample()
  const add = (path, duration, start) => { const media = addMedia(doc, { kind: 'audio', name: path, path, duration }); const track = addTrack(media.doc); const placed = placeMedia(track.doc, media.id, { track: track.id, start }); doc = placed.doc; return placed.id }
  const song = add('song.mp3', 7, 1), voice = add('voice.mp3', 30, 0)
  assert.equal(run(doc, 'set-move', { item: title, when: 'loop', move: 'Pulse', beats: '3,4' }).items.find(item => item.id === title).props.moves.loop.sound, undefined, 'two sounds: not known which')
  doc = run(doc, 'set-move', { item: title, when: 'loop', move: 'Pulse', beats: '3,4,5', sound: song })
  const heard = edit => { const item = findItem(edit, title); return item.props.moves.loop.beats.map(beat => Math.round((beat + item.start) * 100) / 100) }
  const shift = (id, by) => ({ ...doc, items: doc.items.map(item => item.id === id ? { ...item, start: item.start + by } : item) })
  assert.deepEqual(heard(commit(doc, shift(voice, 2))), [3, 4, 5])
  assert.deepEqual(heard(commit(doc, shift(song, 0.5))), [3.5, 4.5, 5.5])
  assert.deepEqual(parseEdit(serializeEdit(doc)).items, doc.items)
  assert.throws(() => run(doc, 'set-move', { item: title, when: 'loop', beats: '3', sound: clip }), /not a sound/)
  const again = run(doc, 'set-move', { item: title, when: 'loop', beats: 'none' })
  assert.deepEqual([findItem(again, title).props.moves.loop.sound, findItem(again, title).props.moves.loop.beats], [undefined, undefined])
  const film = run(doc, 'set-move', { item: clip, when: 'loop', move: 'Pulse', beats: '3,4,5', sound: song })
  const quick = commit(film, run(film, 'set-speed', { item: clip, rate: 2 }))
  assert.ok(findItem(quick, clip).length < 11)
  assert.deepEqual(findItem(quick, clip).props.moves.loop.beats, [3, 4, 5], 'a faster clip still moves on the beats of music that kept its speed')
})

test('a move can keep to every second beat', () => {
  const loop = { ...newMove('loop', 'Pulse'), length: 0.2, beats: [0, 1, 2, 3], every: 2 }
  const on = at => shiftAt({ loop }, at, 4).scale > 1
  assert.deepEqual([0.01, 1.01, 2.01, 3.01].map(on), [true, false, true, false])
  assert.deepEqual(parseMoves({ loop }), { loop })
  assert.equal(shiftAt({ loop }, -0.5, 4), STILL)
})

test('keyframes are taken to another time, all or one property, or copied', () => {
  const keys = { x: [{ at: 0, v: 0 }, { at: 1, v: 5, curve: [0, 0, 1, 1] }, { at: 2, v: 9 }], opacity: [{ at: 1, v: 50 }] }
  assert.deepEqual(motion.shiftKeys({ keys }, 1, 1.5).keys, { x: [keys.x[0], { ...keys.x[1], at: 1.5 }, keys.x[2]], opacity: [{ at: 1.5, v: 50 }] })
  assert.deepEqual(motion.shiftKeys({ keys }, 1, 3, false, ['opacity']).keys, { x: keys.x, opacity: [{ at: 3, v: 50 }] })
  assert.deepEqual(motion.shiftKeys({ keys }, 1, 3, true).keys.x.map(key => [key.at, key.v]), [[0, 0], [1, 5], [2, 9], [3, 5]])
  assert.deepEqual(motion.shiftKeys({ keys }, 1, 2).keys.x.map(key => [key.at, key.v]), [[0, 0], [2, 5]], 'what was there gives way')
  assert.equal(motion.shiftKeys({ keys }, 1, 1).keys, keys)
})

test('several items arrive one after another as they are read, and a group arrives as one', () => {
  let { doc } = sample()
  const ids = [[0, 30], [20, -30], [-20, -30]].map(([x, y]) => { const track = addTrack(doc), text = addText(track.doc, { track: track.id, start: 1 }, 'Point', 4); doc = setProps(text.doc, text.id, { x, y }); return text.id })
  doc = run(doc, 'set-move', { item: ids[0], when: 'arrive', move: 'Pop' })
  const next = run(doc, 'stagger', { gap: 0.5 }, 0, ids)
  assert.deepEqual(ids.map(id => findItem(next, id).props.moves.in.wait ?? 0), [1, 0.5, 0])
  assert.deepEqual(ids.map(id => findItem(next, id).props.moves.in.kind), ['Pop', 'Rise', 'Rise'])
  assert.throws(() => run(next, 'stagger', { gap: 0.5 }, 0, ids), /Nothing changed/)
  assert.throws(() => run(doc, 'stagger', { gap: 3 }, 0, ids), /hardly be on screen/)
  assert.throws(() => run(run(doc, 'group', { items: ids.join(',') }), 'stagger', {}, 0, ids), /Ungroup them first/)
})

test('only what goes somewhere is smeared', () => {
  const { doc, title } = sample()
  const item = findItem(run(doc, 'set-move', { item: title, when: 'arrive', move: 'Slide', by: 'Letter' }), title)
  assert.ok(motion.partTravel(item, 0.1, 0.12, 16 / 9) > 0.01)
  assert.equal(motion.partTravel(item, 3, 3.02, 16 / 9), 0)
  const typed = findItem(run(doc, 'set-move', { item: title, when: 'arrive', move: 'Type' }), title)
  assert.equal(motion.partTravel(typed, 0, 0.3, 16 / 9), 0)
})

test('the sample of a move shows it on the item, for every kind', async () => {
  const { moveSample } = await import('../src/move-sample.ts')
  const { doc, title, clip } = sample('A long title that is cut short')
  for (const id of [title, clip]) for (const phase of PHASES) for (const kind of ['None', ...kindsOf(phase)]) {
    const { doc: small, seconds, still } = moveSample(findItem(doc, id), phase, kind)
    assert.ok(seconds > 0 && still > 0 && still < seconds, `${phase} ${kind}`)
    assert.ok(small.items[0].length === seconds && small.items[0].kind !== 'clip')
  }
})

test('select all leaves the items of a locked track out', async () => {
  const { everyItem } = await import('../src/edits/edit-selection.ts')
  const doc = { tracks: [{ id: 'a' }, { id: 'b', locked: true }], items: [{ id: '1', track: 'a' }, { id: '2', track: 'b' }, { id: '3', track: 'a' }] }
  assert.deepEqual(everyItem(doc), ['1', '3'])
})

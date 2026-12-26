import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, placeMedia } from '../src/edit-doc.ts'
import { bRoll, spokenLines } from '../src/edit-sequence.ts'
import { createShotSearch, longest, placedPart, writeShots } from '../src/shots.ts'
import { toolList } from '../src/agent-tools/catalog.ts'
import { createWorker } from '../src/agent-tools/worker.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const settle = async (done, tries = 200) => { while (!done() && tries--) await tick(); assert.ok(done(), 'it never settled') }

/** A pretend desktop side, with what each model knows of the files. */
function desktop({ inUse = 'big', hold } = {}) {
  const side = { inUse, known: { big: new Set(), small: new Set() }, calls: [], stopped: false, bad: new Set(), hold }
  const call = async (command, args = {}) => {
    side.calls.push([command, args])
    if (command === 'search_models') return { supported: true, inUse: side.inUse, models: [] }
    if (command === 'picture_ready') return args.paths.map(path => side.known[side.inUse].has(path))
    if (command === 'picture_prepare_cancel') { side.stopped = true; return }
    if (command === 'search_model_choose') { side.inUse = args.id; return }
    if (command === 'search_model_remove') { side.inUse = null; return }
    if (command === 'picture_find') return [{ file: 1, from: 2, to: 6, at: 4, score: 0.3 }]
    if (command === 'picture_match') { if (side.broken) throw 'No.'; return [{ line: 1, file: 0, from: 5, to: 9, at: 6, score: 0.1 }] }
  }
  const follow = async (command, args, report) => {
    side.calls.push([command, args])
    if (command === 'search_model_install') { report('Downloading… 40%'); await tick(); if (side.refuse) throw side.refuse; side.inUse = args.id; return }
    side.stopped = false
    const model = side.inUse
    report(0.5)
    do { await tick(); if (side.stopped) throw 'Canceled.' } while (side.hold?.has(args.path))
    if (side.bad.has(args.path)) throw 'The pictures of this file can’t be read.'
    side.known[model].add(args.path)
  }
  return { side, search: createShotSearch({ call, follow }) }
}
const prepared = side => side.calls.filter(([command]) => command === 'picture_prepare').map(([, args]) => args.path)

test('files are looked through once, one after another, and a bad one does not hold up the rest', async () => {
  const { side, search } = desktop()
  side.known.big.add('b'); side.bad.add('c')
  await search.refresh()
  search.want(['a', 'b', 'c', 'd'])
  await settle(() => search.get().ready.size === 3)
  assert.deepEqual(prepared(side), ['a', 'c', 'd'])
  assert.deepEqual([...search.get().failed], ['c'])
  assert.equal(search.get().preparing, null)
  search.want(['a', 'b', 'c', 'd'])
  await tick()
  assert.equal(prepared(side).length, 3)
})

test('without a model nothing is looked through, and a download starts it', async () => {
  const { side, search } = desktop({ inUse: null })
  await search.refresh()
  search.want(['a'])
  await tick()
  assert.deepEqual(prepared(side), [])
  const seen = []
  search.subscribe(() => seen.push(search.get().download?.percent))
  await search.install('big')
  await settle(() => search.get().ready.has('a'))
  assert.ok(seen.includes(40))
  assert.equal(search.get().download, null)
})

test('a canceled download says nothing and a failed one says why', async () => {
  const { side, search } = desktop({ inUse: null })
  side.refuse = 'Download canceled.'
  await search.install('big')
  assert.equal(search.get().problem, '')
  side.refuse = 'The download was interrupted.'
  await search.install('big')
  assert.equal(search.get().problem, 'The download was interrupted.')
})

test('another model looks through the footage again', async () => {
  const { side, search } = desktop({ hold: new Set(['b']) })
  await search.refresh()
  search.want(['a', 'b'])
  await settle(() => search.get().preparing?.path === 'b')
  const change = search.choose('small')
  side.hold.clear()
  await change
  await settle(() => search.get().ready.size === 2)
  assert.deepEqual([...side.known.small].sort(), ['a', 'b'])
  await search.remove('small')
  assert.equal(search.get().ready.size, 0)
})

test('a file that leaves the edit is not looked through any further', async () => {
  const { side, search } = desktop({ hold: new Set(['a']) })
  await search.refresh()
  search.want(['a'])
  await settle(() => search.get().preparing?.path === 'a')
  search.want(['b'])
  await settle(() => search.get().ready.has('b'))
  assert.equal(search.get().ready.has('a'), false)
  assert.equal(search.get().failed.has('a'), false)
})

test('footage is looked through again after it was cleared', async () => {
  const { side, search } = desktop()
  await search.refresh()
  search.want(['a'])
  await settle(() => search.get().ready.has('a'))
  const paths = await search.clear()
  assert.equal(search.get().ready.size, 0)
  assert.deepEqual(paths, ['a'])
})

function talk() {
  const raw = newEdit({ id: 'e', name: 'Talk', now: 0 })
  const talking = addMedia(raw, { kind: 'video', path: 'talk.mp4', name: 'talk.mp4', duration: 40, width: 1920, height: 1080, transcript: [{ start: 0, end: 10, text: 'Welcome back to this channel' }, { start: 10, end: 20, text: 'We drove along the coast' }, { start: 20, end: 30, text: 'And had some coffee' }] })
  let doc = placeMedia(talking.doc, talking.id, { track: 't1', start: 0 }).doc
  doc = addMedia(doc, { kind: 'audio', path: 'song.mp3', name: 'song.mp3', duration: 60, width: 0, height: 0 }).doc
  doc = addMedia(doc, { kind: 'video', path: 'IMG_1.mov', name: 'IMG_1.mov', duration: 12, width: 1920, height: 1080 }).doc
  return addMedia(doc, { kind: 'image', path: 'coffee.jpg', name: 'coffee.jpg', duration: 1, width: 800, height: 600 }).doc
}

test('shots are given by file of the edit, without its sounds', async () => {
  const { side, search } = desktop()
  const doc = talk()
  const [found] = await search.find('a road', doc.media, 5)
  assert.deepEqual(side.calls.at(-1)[1], { text: 'a road', paths: ['talk.mp4', 'IMG_1.mov', 'coffee.jpg'], most: 5 })
  assert.deepEqual(found, { media: doc.media[2].id, from: 2, to: 6, at: 4 })
})

test('B-roll is chosen by how it looks, and by name for the rest', async () => {
  const { side, search } = desktop()
  const doc = talk()
  assert.deepEqual(await search.pairings(doc), [], 'no model is known of yet')
  await search.refresh()
  const pairings = await search.pairings(doc)
  assert.equal(pairings[0].line.text, 'We drove along the coast')
  const added = bRoll(doc, pairings).items.slice(1)
  assert.deepEqual(added.map(item => [item.kind, item.media, item.start, item.length, item.sourceStart]), [
    ['clip', doc.media[2].id, 10, 3, 5], ['image', doc.media[3].id, 20, 3, undefined]])
  assert.ok(added.every(item => item.props.muted))
  side.broken = true
  assert.deepEqual(await search.pairings(doc), [], 'names still work when pictures fail')
})

test('a long talk is matched by its fullest lines, in order', () => {
  const lines = ['aa', 'aaaaa', 'a', 'aaaa'].map(text => ({ text }))
  assert.deepEqual(longest(lines, 2).map(line => line.text), ['aaaaa', 'aaaa'])
  assert.equal(spokenLines(talk()).length, 3)
})

test('only a useful part of a shot is put on the timeline', () => {
  const video = { kind: 'video' }
  assert.deepEqual(placedPart({ from: 4, to: 7, at: 5 }, video), { from: 4, length: 3 })
  assert.deepEqual(placedPart({ from: 0, to: 60, at: 30 }, video), { from: 28, length: 10 })
  assert.deepEqual(placedPart({ from: 0, to: 60, at: 59 }, video), { from: 50, length: 10 })
  assert.equal(placedPart({ from: 0, to: 0, at: 0 }, { kind: 'image' }), undefined)
  const doc = talk()
  const { doc: placed, id } = placeMedia(doc, doc.media[2].id, { track: 't1', start: 40, part: { from: 9, length: 10 } })
  const item = placed.items.find(entry => entry.id === id)
  assert.deepEqual([item.sourceStart, item.length], [9, 3], 'it ends with the file')
})

test('the assistant can look for a shot only when a model is there', async () => {
  assert.ok(!toolList(true).some(tool => tool.name === 'find-shot'))
  assert.ok(toolList(false, false, true).some(tool => tool.name === 'find-shot'))
  const doc = talk()
  const asked = []
  const helpers = { sound: async () => undefined, show: () => true, stopped: () => false, remember() {}, shots: async (media, what, most) => { asked.push([media.map(file => file.id), what, most]); return 'here' } }
  const worker = createWorker({ base: () => doc, time: 0, selection: [], pins: [], helpers, planning: true })
  assert.match(JSON.stringify(await worker.run('find-shot', { what: 'a road', media: doc.media[2].id })), /here/)
  assert.deepEqual(asked, [[[doc.media[2].id], 'a road', 8]])
  assert.match(JSON.stringify(await worker.run('find-shot', { what: 'a road', media: 'm99' })), /no media m99/)
})

test('the assistant hears where a shot is and what was not searched', () => {
  const { media } = talk()
  const text = writeShots([{ media: media[2].id, from: 2, to: 6.5, at: 4 }, { media: media[3].id, from: 0, to: 0, at: 0 }], media, { ready: new Set(['IMG_1.mov']), failed: new Set(['coffee.jpg']) })
  assert.match(text, new RegExp(`${media[2].id} "IMG_1.mov" 2.0-6.5s of the file, best at 4.0s`))
  assert.match(text, /"coffee.jpg" picture/)
  assert.match(text, /1 of 3 files are still being looked through/)
  assert.match(text, new RegExp(`could not be looked through: ${media[3].id}`))
})

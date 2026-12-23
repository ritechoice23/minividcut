import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, editDuration, metaOf, newEdit, parseEdit, placeMedia, serializeEdit } from '../src/edit-doc.ts'
import { addMarker, setMarkerState } from '../src/edit-markers.ts'
import { compileMix, setProps } from '../src/edit-render.ts'
import { explainMentions, mentionMatches, mentionQuery } from '../src/edit-mentions.ts'
import { aboutPlan, asksForSeveral, REVIEW_STEPS, workTurn } from '../src/agent-tools/prompt.ts'
import { runWork } from '../src/agent-tools/run.ts'
import { addToSet, durationText, MAX_VIDEOS, setOf } from '../src/agent-tools/videos.ts'
import { createHearing } from '../src/agent-tools/hear.ts'
import { createWorker, MAX_LOOKS } from '../src/agent-tools/worker.ts'

const file = (name, more = {}) => ({ kind: 'video', path: `C:/${name}`, name, duration: 30, width: 1920, height: 1080, transcript: [], ...more })
function edit(...files) {
  let doc = newEdit({ id: 'source', name: 'Talk', now: 1 })
  let at = 0
  for (const one of files) {
    const added = addMedia(doc, one)
    doc = placeMedia(added.doc, added.id, { track: 't1', start: at }).doc
    at += one.duration
  }
  return doc
}
const line = text => [{ start: 1, end: 2, text, words: [{ text, start: 1, end: 2 }] }]
function working(start, helpers = {}, more = {}) {
  const state = { doc: start, shown: [], saved: [] }
  const worker = createWorker({
    base: () => state.doc, time: 0, selection: [], pins: [], ...more,
    helpers: { sound: async () => undefined, stopped: () => false, remember() {}, show: draft => { state.shown.push(draft); return true },
      save: async (draft, name) => { state.saved.push(draft); return { id: `v${state.saved.length}`, name } }, ...helpers },
  })
  return { worker, state }
}
const cut = (worker, start, end) => worker.run('delete-range', { start, end, reason: 'x' })

test('several videos come out of one edit, each from the whole of it, and the edit stays as it was', async () => {
  const doc = edit(file('a.mp4'))
  const { worker, state } = working(doc)
  assert.ok(!(await cut(worker, 0, 20)).error)
  const first = await worker.run('save-video', { name: 'The end', reason: 'x' })
  assert.match(first.text, /Saved “The end”, 10.0s/)
  assert.equal(state.shown.at(-1), doc)
  assert.equal(worker.steps.length, 0)
  assert.ok((await worker.run('save-video', { name: 'Copy', reason: 'x' })).error, 'an unchanged edit is not a new video')
  assert.ok(!(await cut(worker, 5, 30)).error)
  await worker.run('save-video', { name: 'The start', reason: 'x' })
  assert.deepEqual(state.saved.map(editDuration), [10, 5])
  assert.deepEqual(worker.videos.map(video => [video.id, video.name, video.length]), [['v1', 'The end', 10], ['v2', 'The start', 5]])
})

test('the next video starts from the edit as the person has it by then', async () => {
  const doc = edit(file('a.mp4'))
  const { worker, state } = working(doc)
  await cut(worker, 0, 20)
  await worker.run('save-video', { name: 'One', reason: 'x' })
  state.doc = { ...edit(file('a.mp4', { duration: 12 })), updatedAt: 99 }
  await cut(worker, 0, 2)
  assert.equal(editDuration(worker.steps.at(-1).doc), 10)
})

test('a video with a fresh mistake is not saved until it was pointed out', async () => {
  const { worker, state } = working(edit(file('a.mp4')))
  await worker.run('add-text', { text: 'Too quick to read by anyone at all', at: 3, length: 0.3, reason: 'x' })
  const refused = await worker.run('save-video', { name: 'One', reason: 'x' })
  assert.ok(refused.error)
  assert.match(refused.text, /Not saved yet/)
  assert.equal(state.saved.length, 0)
  assert.ok(!(await worker.run('save-video', { name: 'One', reason: 'meant so' })).error)
  assert.equal(state.saved.length, 1)
})

test('a copy can be kept while work goes on, saving has a limit, and planning saves nothing', async () => {
  const { worker, state } = working(edit(file('a.mp4')))
  await cut(worker, 0, 5)
  for (let at = 0; at < MAX_VIDEOS; at++) assert.ok(!(await worker.run('save-video', { name: `v${at}`, then: 'carry-on', reason: 'x' })).error)
  assert.equal(worker.steps.length, 1)
  assert.match((await worker.run('save-video', { name: 'more', reason: 'x' })).text, /as many as/)
  assert.equal(state.saved.length, MAX_VIDEOS)
  const plan = working(edit(file('a.mp4')), {}, { planning: true })
  assert.ok((await plan.worker.run('save-video', { name: 'x', then: 'carry-on', reason: 'x' })).error)
  assert.equal(plan.state.saved.length, 0)
})

test('videos already saved are reported when the request fails after them', async () => {
  const { worker } = working(edit(file('a.mp4')))
  let turn = 0
  const result = await runWork({ worker, first: 'x', progress() {}, saved() {}, failed: () => false, reply() {},
    send: async (_, report) => {
      if (turn++) throw Error('gone')
      report({ kind: 'tool', call: 1, name: 'delete-range', args: { start: 0, end: 5, reason: 'x' } })
      report({ kind: 'tool', call: 2, name: 'save-video', args: { name: 'One', reason: 'x' } })
      await worker.run('read-edit', {})
      throw Error('gone')
    } })
  assert.deepEqual(result.videos.map(video => video.name), ['One'])
  assert.deepEqual(result.changes, [])
  assert.match(result.note, /saved/)
})

test('a set is found from the recording and from each of its videos, without deleted ones', () => {
  const data = new Map()
  const store = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
  addToSet(store, 'source', 'a')
  addToSet(store, 'a', 'b')
  const list = ['source', 'a', 'b'].map(id => ({ ...metaOf(newEdit({ id, name: id, now: 1 })) }))
  for (const id of ['source', 'a', 'b']) assert.deepEqual([setOf(store, list, id).source?.id, setOf(store, list, id).videos.map(video => video.id)], ['source', ['a', 'b']])
  assert.deepEqual(setOf(store, list.slice(0, 2), 'source').videos.map(video => video.id), ['a'])
  assert.deepEqual(setOf(store, list, 'other').videos, [])
  data.set('minividcut.edit-sets.v1', '{broken')
  assert.deepEqual(setOf(store, list, 'source').videos, [])
  assert.equal(durationText(59.6), '1:00')
})

test('asking for more than one video is understood, and other wishes are not', () => {
  for (const yes of ['make 5 shorts from this', 'Turn this into three short vertical videos', 'cut this into several clips', 'give me multiple versions']) assert.ok(asksForSeveral(yes), yes)
  for (const no of ['make this shorter', 'cut 5 seconds from the start', 'how do I make several videos?', 'add two texts', 'make the clips brighter']) assert.ok(!asksForSeveral(no), no)
  assert.ok(aboutPlan(REVIEW_STEPS).includes(REVIEW_STEPS))
})

test('the louder recording comes down to the quieter one, and nothing else changes', async () => {
  const doc = edit(file('a.mp4', { transcript: line('hello') }), file('b.mp4', { transcript: line('there') }), file('music.mp4'))
  const { worker } = working(doc, { loudness: async (_, id) => ({ m1: -14, m2: -20.2, m3: -5 })[id] })
  assert.ok(!(await worker.run('match-volume', { reason: 'x' })).error)
  assert.deepEqual(worker.steps[0].doc.items.map(item => item.props?.gain), [-6, undefined, undefined])
  const same = working(doc, { loudness: async () => -16 })
  assert.match((await same.worker.run('match-volume', { reason: 'x' })).text, /already about as loud/)
})

test('a speaker is centred, pieces of one shot do not jump, and no face is said', async () => {
  let doc = { ...edit(file('a.mp4'), file('b.mp4')), format: 'portrait' }
  doc = { ...doc, items: [...doc.items, { ...doc.items[0], id: 'i9', start: 60, sourceStart: 0 }] }
  const faces = { i1: { x: 0.7, y: 0.4 }, i9: { x: 0.72, y: 0.41 }, i2: null }
  const { worker } = working(doc, { face: async (_, clip) => faces[clip.id] })
  const answer = await worker.run('center-speaker', { items: ['i1', 'i2', 'i9'], reason: 'x' })
  assert.match(answer.text, /No clear face in i2/)
  const [one, , nine] = worker.steps[0].doc.items
  assert.ok(one.props.x < 0)
  assert.equal(one.props.x, nine.props.x)
  assert.ok((await worker.run('center-speaker', { items: ['i2'], reason: 'x' })).error)
})

test('stills on a sheet count like any other picture', async () => {
  const { worker } = working(edit(file('a.mp4')), { look: async (_, times) => ({ times, images: times.map(() => 'data:') }), board: async (_, media, times) => ({ times, image: `data:${media}` }) })
  const sheet = await worker.run('overview', { media: 'm1', from: 10, to: 20, count: 5 })
  assert.deepEqual(sheet.images, ['data:m1'])
  assert.match(sheet.text, /11.0s, 13.0s, 15.0s, 17.0s, 19.0s/)
  for (let left = MAX_LOOKS - 5; left >= 16; left -= 16) assert.ok(!(await worker.run('overview', { count: 16, from: left / 100 })).error)
  assert.match((await worker.run('overview', { count: 16 })).text, /more pictures/)
  assert.ok((await worker.run('overview', { from: 40 })).error)
})

test('missing files are always brought up', async () => {
  const { worker } = working(edit(file('a.mp4')), {}, { missing: ['m1'] })
  assert.match((await worker.run('check-edit', {})).text, /a\.mp4 is gone from the disk/)
  assert.match(workTurn({ request: 'x', doc: edit(file('a.mp4')), time: 0, selection: [], missing: ['a.mp4'] }), /gone from the disk/)
})

test('only the person approves a marker, and its state is kept on disk', async () => {
  const doc = setMarkerState(addMarker(edit(file('a.mp4')), 4, 'Cut the cough'), 'k1', 'todo')
  assert.equal(parseEdit(serializeEdit(doc)).markers[0].state, 'todo')
  const { worker } = working(doc)
  assert.match((await worker.run('read-edit', {})).text, /"Cut the cough" \(todo\)/)
  assert.match((await worker.run('set-marker-state', { id: 'k1', state: 'approved', reason: 'x' })).text, /Only the person/)
  await worker.run('set-marker-state', { id: 'k1', state: 'ready', reason: 'x' })
  assert.equal(worker.steps[0].doc.markers[0].state, 'ready')
  assert.equal(setMarkerState(doc, 'k1').markers[0].state, undefined)
  assert.equal(parseEdit(serializeEdit(doc).replace('"todo"', '"boss"')).markers[0].state, undefined)
})

test('the strength of the clean-up reaches the export', async () => {
  const doc = edit(file('a.mp4'))
  const { worker } = working(doc)
  await worker.run('set-enhance', { item: 'i1', strength: 20, reason: 'x' })
  assert.deepEqual(compileMix(worker.steps[0].doc).map(sound => [sound.enhance, sound.noise]), [[true, 20]])
  assert.equal(compileMix(setProps(doc, 'i1', { enhance: true }))[0].noise, 10)
  assert.ok((await worker.run('set-enhance', { item: 'i1', strength: 90, reason: 'x' })).error)
})

test('things are pointed at by name', () => {
  const doc = addMarker(edit(file('talk one.mp4'), ...Array.from({ length: 11 }, () => file('b.mp4', { duration: 2 }))), 4, 'Here')
  assert.deepEqual(mentionQuery('cut @shot 1', 11), { from: 4, query: 'shot 1' })
  assert.equal(mentionQuery('mail me@home', 12), null)
  assert.ok(mentionMatches(doc, 'talk').some(entry => entry.name === 'talk one.mp4'))
  assert.deepEqual(mentionMatches(doc, 'shot 2 and then'), [])
  assert.equal(explainMentions(doc, 'trim @shot 12'), '“@shot 12” is the item i12.')
  assert.match(explainMentions(doc, 'use @Talk One.mp4 at @marker Here'), /m1.*k1/)
  assert.equal(explainMentions(doc, 'nothing here'), '')
})

test('the assistant can transcribe a file, and goes on waiting for a long one', async () => {
  let finish, asked = 0
  const run = (_file, progress) => { asked++; progress(0.4); return new Promise(done => { finish = done }) }
  const hear = createHearing({ run, cancel() {} }, () => false, 20)
  const { worker, state } = working(edit(file('a.mp4')), { hear })
  const early = await worker.run('transcribe', { media: 'm1', reason: 'x' })
  assert.match(early.text, /40% done.*again/)
  finish(line('hello'))
  const done = await worker.run('transcribe', { media: 'm1', reason: 'x' })
  assert.ok(!done.error, done.text)
  assert.equal(asked, 1)
  assert.equal(state.shown.at(-1).media[0].transcript[0].text, 'hello')
  assert.match((await worker.run('transcribe', { media: 'm1', reason: 'x' })).text, /already known/)
})

test('stopping the request stops the listening', async () => {
  let stop = false, canceled = 0, end
  const hear = createHearing({ run: () => new Promise(done => { end = done }), cancel: () => { canceled++; end([]) } }, () => stop)
  const waiting = hear({ id: 'm1' })
  stop = true
  assert.deepEqual(await waiting, { cues: [] })
  assert.equal(canceled, 1)
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BRAND } from '../src/brand.ts'
import { addMedia, editDuration, newEdit, parseEdit, placeMedia } from '../src/edit-doc.ts'
import { checkEdit, isAdvice } from '../src/agent-tools/check.ts'
import { soundingParts } from '../src/agent-tools/extras.ts'
import { createWorker } from '../src/agent-tools/worker.ts'

const picture = name => ({ kind: 'image', path: `C:/brand/${name}`, name, duration: 1, width: 1024, height: 1024 })
const files = { logo: picture('logo.png'), backdrop: picture('backdrop.png') }
const song = { kind: 'audio', path: 'C:/music/calm.mp3', name: 'Calm piano', duration: 8, width: 0, height: 0 }
const words = ['carry', 'your', 'own', 'baby', 'in', 'twin'].map((text, at) => ({ text, start: 2 + at * 0.4, end: 2.3 + at * 0.4 }))
function edit(format = 'landscape') {
  const added = addMedia({ ...newEdit({ id: 'e', name: 'E', now: 1 }), format }, { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 20, width: 1920, height: 1080, transcript: [{ start: 2, end: 4.3, text: words.map(word => word.text).join(' '), words }] })
  return placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
}
function working(doc, helpers = {}, more = {}) {
  const calls = []
  const worker = createWorker({ base: () => doc, time: 0, selection: [], pins: [], ...more, helpers: {
    sound: async () => undefined, show: () => true, stopped: () => false, remember() {},
    brand: async () => files, canExport: true,
    findMusic: async (...args) => { calls.push(['find', ...args]); return { tracks: [{ id: 'k1', title: 'Calm piano' }], more: true } },
    getMusic: async (...args) => { calls.push(['get', ...args]); return song },
    relisten: async (file, start, seconds) => { calls.push(['listen', file.id, start, seconds]); return 'your own baby in twine' },
    ...helpers } })
  return { worker, calls, now: () => worker.steps.at(-1)?.doc }
}

test('the facts an assistant gets match the website', async () => {
  const site = readFileSync(new URL('../website/lib/site.ts', import.meta.url), 'utf8')
  for (const fact of [BRAND.name, BRAND.line, BRAND.about, BRAND.source, BRAND.home.slice(0, -1)]) assert.ok(site.includes(fact), fact)
  const { text } = await working(edit()).worker.run('about-minividcut', {})
  for (const fact of [BRAND.home, BRAND.download, BRAND.lime, BRAND.about]) assert.ok(text.includes(fact), fact)
})

for (const format of ['landscape', 'portrait']) test(`the closing frame blends in over a ${format} video and passes the check`, async () => {
  const doc = edit(format)
  const { worker, now } = working(doc)
  const answer = await worker.run('add-end-card', { reason: 'x' })
  assert.ok(!answer.error, answer.text)
  const made = now().items.filter(item => !doc.items.some(old => old.id === item.id))
  assert.equal(made.length, 5)
  assert.equal(new Set(now().items.map(item => item.id)).size, now().items.length)
  for (const item of made) {
    assert.equal(item.start, 19.4)
    assert.deepEqual(item.props.motion.map(key => [key.at, key.opacity]), [[0, 0], [0.6, 100]])
  }
  assert.ok(made.some(item => item.text === BRAND.address))
  // The backdrop covers the video, and the logo lies over the backdrop.
  const level = item => now().tracks.findIndex(track => track.id === item.track)
  const [backdrop, logo] = made.filter(item => item.kind === 'image')
  assert.ok(level(doc.items[0]) < level(backdrop) && level(backdrop) < level(logo))
  assert.equal(editDuration(now()), 24.4)
  assert.deepEqual(checkEdit(now()).filter(problem => !isAdvice(problem)), [])
  assert.deepEqual(parseEdit(JSON.stringify(now()))?.items, now().items, 'it is the same after saving and opening')
})

test('a closing frame for someone else carries nothing of MiniVidCut', async () => {
  const { worker, now } = working(edit())
  await worker.run('add-end-card', { title: 'Grace Chapel', link: 'grace.example', reason: 'x' })
  assert.deepEqual(now().items.filter(item => item.kind === 'text').map(item => item.text), ['Grace Chapel', 'grace.example'])
  assert.ok(!now().media.some(media => media.path === files.logo.path))
  assert.ok((await worker.run('add-end-card', { title: 'X', logo: 'm1', reason: 'x' })).error, 'a video is not a logo')
})

test('anything seen can fade, and nothing that already moves is overwritten', async () => {
  const { worker, now } = working(edit())
  await worker.run('add-shape', { shape: 'rectangle', at: 5, length: 4, reason: 'x' })
  const id = now().items.at(-1).id
  assert.ok(!(await worker.run('fade', { items: [id], in: 1, out: 1, reason: 'x' })).error)
  assert.deepEqual(now().items.at(-1).props.motion.map(key => [key.at, key.opacity]), [[0, 0], [1, 100], [3, 100], [4, 0]])
  assert.match((await worker.run('fade', { items: [id], in: 1, reason: 'x' })).text, /keyframes/)
  assert.ok((await worker.run('fade', { items: ['i1'], reason: 'x' })).error)
})

test('music is found, then repeats quietly under the whole edit', async () => {
  const { worker, calls, now } = working(edit())
  assert.match((await worker.run('find-music', { words: 'calm piano' })).text, /k1 "Calm piano"[\s\S]*page 2/)
  const answer = await worker.run('add-music', { track: 'k1', reason: 'asked' })
  assert.ok(!answer.error, answer.text)
  const music = now().items.find(item => item.kind === 'audio')
  assert.deepEqual([music.start, music.length, music.loop, music.props.duck, music.props.gain], [0, 20, true, true, -18])
  await worker.run('add-music', { track: 'k2', kind: 'effect', at: 3, reason: 'asked' })
  const effect = now().items.filter(item => item.kind === 'audio').at(-1)
  assert.deepEqual([effect.start, effect.length, effect.loop, effect.props.duck], [3, 8, undefined, undefined])
  assert.notEqual(effect.track, music.track)
  assert.deepEqual(calls.map(call => call.at(call[0] === 'get' ? 2 : 1)), ['calm piano', 'music', 'effect'])
})

test('a stretch is heard afresh exactly as it is cut', async () => {
  const doc = edit()
  const cut = { ...doc, items: [{ ...doc.items[0], sourceStart: 2.2, length: 5 }] }
  assert.deepEqual(soundingParts(cut, 0, 2).map(({ start, seconds }) => [start, seconds]), [[2.2, 2]])
  const { worker, calls } = working(cut)
  const { text } = await worker.run('listen-again', { from: 0, to: 2 })
  assert.deepEqual(calls[0], ['listen', 'm1', 2.2, 2])
  assert.match(text, /heard now “your own baby in twine”/)
  assert.ok((await worker.run('listen-again', { from: 0, to: 60 })).error === undefined, 'the end of the edit is the limit')
  assert.ok((await working(edit()).worker.run('listen-again', { from: 0, to: 0.1 })).error)
})

test('an export waits for the finished draft, and only happens when asked for', async () => {
  const { worker, now } = working(edit())
  await worker.run('add-end-card', { reason: 'x' })
  assert.equal(worker.toExport, undefined)
  assert.ok(!(await worker.run('export-video', {})).error)
  await worker.run('add-music', { track: 'k1', reason: 'x' })
  assert.equal(worker.toExport, now())
  for (const { worker: other } of [working(edit(), { canExport: false }), working(edit(), {}, { planning: true })]) {
    assert.ok((await other.run('export-video', {})).error)
    assert.equal(other.toExport, undefined)
  }
})

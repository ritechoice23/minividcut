import assert from 'node:assert/strict'
import test from 'node:test'
import { FRAME } from '../src/edit-analysis.ts'
import { addMedia, newEdit, placeMedia, splitAt } from '../src/edit-doc.ts'
import { askHistory } from '../src/edit-ask.ts'
import { setProps } from '../src/edit-render.ts'
import { checkEdit, checkFootage, isAdvice } from '../src/agent-tools/check.ts'
import { addNote, addPast, ALL_VIDEOS, briefFor, forgetNotes, notesFor, pastFor, saveBrief } from '../src/agent-tools/keep.ts'
import { measurePicture, writeColour } from '../src/agent-tools/picture.ts'
import { asksToFinish, criticFound, finishesAtOnce, workTurn } from '../src/agent-tools/prompt.ts'
import { captionLines } from '../src/edit-canvas.ts'
import { runWork } from '../src/agent-tools/run.ts'
import { loudnessOver } from '../src/agent-tools/sound.ts'
import { MAX_READ, removeRanges, writeWords } from '../src/agent-tools/speech.ts'
import { createWorker } from '../src/agent-tools/worker.ts'

const file = (name, more = {}) => ({ kind: 'video', path: `C:/${name}`, name, duration: 60, width: 1920, height: 1080, transcript: [], ...more })
function edit(...files) {
  let doc = newEdit({ id: 'e', name: 'Talk', now: 1 })
  let at = 0
  for (const one of files) { const added = addMedia(doc, one); doc = placeMedia(added.doc, added.id, { track: 't1', start: at }).doc; at += one.duration }
  return doc
}
const line = [{ start: 1, end: 2, text: 'hello', words: [{ text: 'hello', start: 1, end: 2 }] }]
const working = (doc, helpers = {}, more = {}) => createWorker({ base: () => doc, time: 0, selection: [], pins: [], ...more, helpers: { sound: async () => undefined, stopped: () => false, remember() {}, show: () => true, ...helpers } })
const kinds = problems => problems.map(problem => problem.kind)
const store = () => { const data = new Map(); return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) } }

test('a bare cut inside a shot is pointed out, and not when something hides it or nothing jumps', () => {
  const cut = removeRanges(edit(file('a.mp4')), [{ start: 10, end: 12 }])
  assert.ok(kinds(checkEdit(cut)).includes('jump-cut'))
  assert.ok(checkEdit(cut).filter(problem => problem.kind === 'jump-cut').every(isAdvice))
  const later = cut.items.find(item => item.start > 1)
  assert.ok(!kinds(checkEdit(setProps(cut, later.id, { scale: 115 }))).includes('jump-cut'), 'framed closer')
  assert.ok(!kinds(checkEdit(splitAt(edit(file('a.mp4')), 'i1', 10))).includes('jump-cut'), 'a plain split')
})

test('captions can be made bigger, and wrap instead of leaving the frame', async () => {
  assert.deepEqual(captionLines([100, 100, 200], 200, 100), { scale: 0.5, rows: [0, 0, 0], widths: [400] })
  assert.deepEqual(captionLines([100, 100, 200], 200, 150), { scale: 0.75, rows: [0, 0, 1], widths: [200, 200] })
  assert.equal(captionLines([50, 50], 200, 100).scale, 1)
  assert.equal(captionLines([400], 200, 200).scale, 0.5)
  const worker = working(edit(file('a.mp4'), file('b.mp4')))
  await worker.run('set-caption-size', { percent: 140, reason: 'x' })
  assert.deepEqual(worker.steps[0].doc.items.map(item => item.props.captionSize), [140, 140])
  assert.match((await worker.run('read-edit', {})).text, /at 140%/)
  assert.ok((await worker.run('set-caption-size', { percent: 500, reason: 'x' })).error)
})

test('shots of one length are pointed out, natural ones are not', () => {
  const lengths = parts => edit(...parts.map((duration, at) => file(`${at}.mp4`, { duration })))
  assert.ok(kinds(checkEdit(lengths([3, 3, 3, 3, 3.1, 3]))).includes('same-length'))
  assert.ok(!kinds(checkEdit(lengths([3, 5, 2, 3, 7, 3]))).includes('same-length'))
})

test('text over the edge of the frame is a mistake, text inside it is not', async () => {
  const worker = working(edit(file('a.mp4')))
  await worker.run('add-text', { text: 'Hello', at: 1, length: 3, reason: 'x' })
  const { doc } = worker.steps[0]
  const id = doc.items.find(item => item.kind === 'text').id
  assert.ok(!kinds(checkEdit(doc)).includes('text-off'))
  assert.ok(kinds(checkEdit(setProps(doc, id, { y: 52 }))).includes('text-off'))
  assert.ok(kinds(checkEdit(setProps(doc, id, { x: 60 }))).includes('text-off'))
})

test('black, frozen and far apart recordings are measured, and one bad file does not hide the rest', async () => {
  const doc = edit(file('a.mp4', { transcript: line }), file('b.mp4', { transcript: line }), file('c.mp4'))
  const seen = { m1: { brightness: 2, warmth: 0, saturation: 0, white: 5 }, m3: { brightness: 90, warmth: 0, saturation: 9, white: 200, still: true } }
  const found = await checkFootage(doc, { stopped: () => false, colour: async (_, clip) => { if (!seen[clip.media]) throw Error('gone'); return seen[clip.media] }, loudness: async (_, id) => ({ m1: -15, m2: -24 })[id] })
  assert.deepEqual(kinds(found), ['still', 'dark', 'uneven'].sort((a, b) => kinds(found).indexOf(a) - kinds(found).indexOf(b)))
  assert.match(found.at(-1).text, /9 dB louder/)
  const evened = setProps(doc, 'i1', { gain: -9 })
  assert.deepEqual(await checkFootage(evened, { stopped: () => false, loudness: async (_, id) => ({ m1: -15, m2: -24 })[id] }), [])
})

test('a plain cut never lands inside a word, and stays put anywhere else', async () => {
  const cut = async (start, end) => { const worker = working(edit(file('a.mp4', { transcript: line }))); const said = await worker.run('delete-range', { start, end, reason: 'x' }); return [said.text, worker.steps[0].doc.items.map(item => +(item.sourceStart).toFixed(2))] }
  const [moved, clips] = await cut(1.8, 5)
  assert.match(moved, /moved to 2\.00-5\.00/)
  assert.deepEqual(clips, [0, 5])
  assert.doesNotMatch((await cut(3, 5))[0], /moved to/)
})

test('advice is told when asked for, but never holds up a finished request', async () => {
  const worker = working(edit(file('a.mp4')))
  await worker.run('delete-range', { start: 10, end: 12, reason: 'x' })
  assert.deepEqual(await worker.unchecked(), [])
  assert.match((await worker.run('check-edit', {})).text, /No mistakes found\.\nWorth a thought[\s\S]*picture jumps/)
})

test('a picture is described by its darkest and lightest parts and by whether it moves', () => {
  const frame = level => new Uint8Array(FRAME).fill(level)
  const join = (...frames) => { const all = new Uint8Array(FRAME * frames.length); frames.forEach((one, at) => all.set(one, at * FRAME)); return all }
  assert.equal(measurePicture(join(frame(100), frame(101)), 2).still, true)
  const lit = measurePicture(join(frame(0), frame(255)), 2)
  assert.deepEqual([lit.still, lit.black, lit.white, lit.crushed, lit.blown], [false, 0, 255, 0.5, 0.5])
  assert.match(writeColour('i1', lit), /50% pure black, 50% blown out/)
})

test('a long talk is read in parts that overlap', () => {
  const words = Array.from({ length: MAX_READ + 400 }, (_, at) => ({ text: at % 10 === 9 ? 'end.' : 'word', start: at * 0.4, end: at * 0.4 + 0.3, track: 't1' }))
  const first = writeWords(words, { start: 0, end: Infinity })
  const second = writeWords(words, { start: first.next, end: Infinity })
  const numbers = text => [...text.matchAll(/#(\d+)/g)].map(match => +match[1])
  assert.ok(numbers(second.text)[0] < numbers(first.text).at(-1))
  assert.equal(second.next, undefined)
  assert.ok(numbers(second.text).at(-1) >= words.length - 4)
})

test('pictures come with what shows and how loud it is, within their own limit', async () => {
  const steps = new Uint8Array(3000).fill(0).fill(255, 1500)
  assert.deepEqual(loudnessOver(edit(file('a.mp4')), new Map([['m1', steps]]), { start: 0, end: 60 }, 2), [0, 1])
  let loud
  const worker = working(edit(file('a.mp4')), { sound: async () => steps, look: async (_, times) => ({ times, images: times.map(() => 'x') }), board: async (_doc, _media, times, bars) => { loud = bars; return { times, image: 'x' } } }, { stills: 5 })
  assert.match((await worker.run('look-at', { times: [2] })).text, /2.0s: i1 clip/)
  assert.ok(!(await worker.run('overview', { count: 4 })).error)
  assert.deepEqual([loud.length, loud[0].length, Math.max(...loud[0]), Math.min(...loud[3])], [4, 32, 0, 1])
  assert.match((await worker.run('look-at', { times: [3] })).text, /Only 0 more/)
})

test('a second look is made once, sent back only when it found something, and never without work', async () => {
  const go = async (critic, change = true) => {
    const worker = working(edit(file('a.mp4')))
    const sent = []
    const result = await runWork({ worker, first: 'do it', critic, progress() {}, saved() {}, reply() {}, failed: () => false, send: async (turn, report) => {
      sent.push(turn)
      if (change && sent.length === 1) { report({ kind: 'tool', call: 1, name: 'delete-range', args: { start: 0, end: 5, reason: 'x' } }); await worker.run('read-edit', {}) }
      return 'Done.'
    } })
    return { sent, result }
  }
  assert.equal((await go(async () => 'Good.')).sent.length, 1)
  const { sent } = await go(async () => '0:03 the start drags.')
  assert.equal(sent.length, 2)
  assert.match(sent[1], /start drags/)
  assert.equal((await go(async () => assert.fail('nothing to look at'), false)).sent.length, 1)
  const broken = await go(async () => { throw Error('gone') })
  assert.equal(broken.result.changes.length, 1)
  assert.equal(broken.result.note, 'The second look could not be made.')
  assert.ok(criticFound('Good start, but the end drags.'))
})

test('what holds for all videos and the first wish for an edit are kept, sent and can be forgotten', () => {
  const kept = store()
  addNote(kept, ALL_VIDEOS, 'captions in yellow')
  for (let at = 0; at < 80; at++) addNote(kept, `e${at}`, 'x')
  assert.deepEqual(notesFor(kept, ALL_VIDEOS), ['captions in yellow'])
  saveBrief(kept, 'e', 'A calm vertical video.')
  assert.equal(briefFor(kept, 'other'), '')
  assert.match(workTurn({ request: 'x', doc: edit(file('a.mp4')), time: 0, selection: [], always: notesFor(kept, ALL_VIDEOS), brief: briefFor(kept, 'e') }), /calm vertical[\s\S]*captions in yellow/)
  addPast(kept, 'e79', 'Make it\nshort', ['Cut “a”', 'Add text'])
  assert.deepEqual(pastFor(kept, 'e79'), ['“Make it short”: Cut “a”; Add text'])
  assert.deepEqual(notesFor(kept, 'e79'), ['x'])
  assert.match(workTurn({ request: 'x', doc: edit(file('a.mp4')), time: 0, selection: [], past: pastFor(kept, 'e79') }), /before[\s\S]*Make it short/)
  forgetNotes(kept, ALL_VIDEOS)
  assert.deepEqual(notesFor(kept, ALL_VIDEOS), [])
  assert.equal(notesFor(kept, 'e79').length, 1)
})

test('finishing without being asked first has to be said', () => {
  for (const yes of ['finish this video, don’t ask', "finish this and don't ask me first", 'Finish the video without asking.', 'finish this video, just go straight ahead']) assert.ok(finishesAtOnce(yes), yes)
  for (const no of ['finish this video', 'don’t ask', 'make it blue without asking']) assert.ok(!finishesAtOnce(no), no)
  assert.ok(asksToFinish('finish this video'))
})

test('the last answer stays whole, since “go” may be about it', () => {
  const plan = 'line '.repeat(300) + 'LAST'
  assert.match(askHistory([{ request: 'a', reply: plan, steps: [] }]), /LAST/)
  assert.doesNotMatch(askHistory([{ request: 'a', reply: plan, steps: [] }, { request: 'b', reply: 'ok', steps: [] }]), /LAST/)
})

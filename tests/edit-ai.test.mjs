import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { EFFECTS, TRANSITIONS, addMedia, laneItems, newEdit, placeMedia, setMediaTranscript, trackWords } from '../src/edit-doc.ts'
import {
  applyChanges, assistIntro, assistLines, assistOps, assistTurn, buildEditPrompt, mergePlans, parseAssist, parseEditPlan, planToChanges, targetMedia, tightenChanges,
} from '../src/edit-ai.ts'
import { JobQueue } from '../src/edit-jobs.ts'

const cue = (start, end, text) => ({ start, end, text, words: text.split(' ').map((word, index, all) => ({ text: word, start: start + (end - start) * index / all.length, end: start + (end - start) * (index + 1) / all.length })) })
const cues = [
  cue(0, 4, 'hello and welcome'), cue(5, 9, 'so um today'), cue(10, 14, 'let me start again'),
  cue(15, 20, 'here is the real point'), cue(21, 26, 'it saves you ten hours'), cue(40, 46, 'thanks for watching'),
]
const video = { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 60, width: 1080, height: 1920 }
function base(transcript = cues) {
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { ...video, transcript })
  return placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
}
const raw = value => JSON.stringify(value)
const lines = cues.map(entry => ({ media: 'm1', cue: entry }))
const op = (fields) => ({ op: 'cut', start: -1, end: -1, line: -1, text: '', seconds: -1, kind: '', reason: 'r', ...fields })

test('the preset prompts put the transcript in and warn that it is untrusted', () => {
  const text = buildEditPrompt({ cues, focus: 'cleanup' })
  assert.match(text, /untrusted/)
  assert.match(text, /let me start again/)
  assert.match(buildEditPrompt({ cues, focus: 'hook' }), /strongest opening/)
})

test('cleanup answers become cuts in media time, and an absurd answer is refused', () => {
  const plan = parseEditPlan(raw({ cuts: [{ start: 1, end: 2, reason: 'retake' }, { start: 9, end: 9, reason: 'bad' }], hook: { line: -1, score: 0, reason: '' } }), cues, 'cleanup')
  assert.deepEqual(plan.cuts.map(cut => cut.range), [{ start: 5, end: 14 }])
  assert.throws(() => parseEditPlan(raw({ cuts: [{ start: 0, end: 5, reason: 'all' }], hook: { line: -1, score: 0, reason: '' } }), cues, 'cleanup'), /too much/)
  assert.throws(() => parseEditPlan('nope', cues, 'cleanup'))
})

test('the opening line must be later in the video and short enough', () => {
  const ok = parseEditPlan(raw({ cuts: [], hook: { line: 4, score: 9, reason: 'strong' } }), cues, 'hook')
  assert.deepEqual(ok.hook.range, { start: 21, end: 26 })
  assert.equal(parseEditPlan(raw({ cuts: [], hook: { line: 0, score: 9, reason: 'x' } }), cues, 'hook').hook, null, 'already at the start')
  assert.equal(mergePlans([ok, { cuts: [], hook: { ...ok.hook, score: 3 } }]).hook.score, 9)
  assert.deepEqual(planToChanges(ok, 'm1').map(change => [change.kind, change.media]), [['hook', 'm1']])
})

test('tightening finds the pauses offline, for each video with words', () => {
  const changes = tightenChanges(base())
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'tighten')
  assert.equal(changes[0].media, 'm1')
  assert.deepEqual(tightenChanges(base([])), [])
})

test('a typed request tells the model what the person pointed at', () => {
  const text = assistTurn({ request: 'fix this', lines, timeline: 'T', locks: ['Titles'], frames: [1, 2.5], context: { media: 'm1', selection: { start: 15, end: 21, text: 'here is the real point' }, playhead: 16, item: 'a clip from 0:00 to 1:00' } })
  assert.match(text, /do not change: Titles/)
  assert.match(text, /pictures show the edit at 1.0 s, 2.5 s/)
  assert.match(text, /selected these words: "here is the real point" \(lines 3 to 3\)/)
  assert.match(text, /playhead is at 16.0 s/)
  assert.match(text, /a clip from 0:00 to 1:00/)
  assert.match(text, /Request: fix this/)
})

test('a typed answer is turned into changes with times from the transcript, and bad operations are dropped', () => {
  const result = parseAssist(raw({
    reply: 'Done.', ops: [
      op({ op: 'cut', start: 2, end: 2, reason: 'retake' }),
      op({ op: 'text', line: 3, text: 'The real point', seconds: 3 }),
      op({ op: 'effect', start: 4, end: 4, kind: 'punch-in' }),
      op({ op: 'effect', start: 4, end: 4, kind: 'sparkle' }),
      op({ op: 'transition', line: 3, kind: 'swipe' }),
      op({ op: 'fix', line: 1, text: 'so today' }),
      op({ op: 'cut', start: 99, end: 100 }),
      op({ op: 'fix', line: 0, text: 'hello and welcome' }),
      op({ op: 'dance' }),
    ],
  }), lines)
  assert.equal(result.reply, 'Done.')
  assert.deepEqual(result.changes.map(change => change.kind), ['cut', 'text', 'effect', 'transition', 'fix'])
  assert.deepEqual(result.changes[0].ranges, [{ start: 10, end: 14 }])
  assert.equal(result.changes[1].at, 15)
  assert.equal(result.changes[1].seconds, 3)
  assert.deepEqual(result.changes[2].range, { start: 21, end: 26 })
  assert.throws(() => parseAssist('x', lines))
  assert.throws(() => parseAssist(raw({ reply: '', ops: [op({ op: 'cut', start: 0, end: 4 })] }), lines), /too much/)
  assert.deepEqual(parseAssist(raw({ reply: 'I cannot see the picture.', ops: [] }), lines).changes, [])
})

test('applying changes uses media time, so it still works after other edits', () => {
  const result = parseAssist(raw({
    reply: '', ops: [
      op({ op: 'cut', start: 2, end: 2 }), op({ op: 'text', line: 3, text: 'Point' }), op({ op: 'effect', start: 4, end: 4, kind: 'colour-pop' }),
      op({ op: 'transition', line: 5, kind: 'crossfade' }), op({ op: 'fix', line: 1, text: 'so right today' }),
    ],
  }), lines)
  const doc = applyChanges(base(), result.changes)
  const clips = laneItems(doc, 't1', 'video')
  assert.ok(clips.every(clip => clip.start >= 0))
  assert.equal(clips.reduce((sum, clip) => sum + clip.length, 0), 56, 'four seconds were cut')
  assert.deepEqual(laneItems(doc, 't1', 'text').map(item => [item.text, item.start]), [['Point', 11]], 'text follows the cut')
  assert.equal(clips.filter(clip => clip.effects.includes('colour-pop')).length, 1)
  assert.equal(clips.filter(clip => clip.transition?.kind === 'crossfade').length, 1)
  assert.ok(trackWords(doc, 't1').some(word => word.text === 'right'), 'the corrected wording shows in the captions')
})

test('a hook is added last and skipped when its line was cut', () => {
  const hook = { id: 'h', kind: 'hook', media: 'm1', label: 'h', detail: '', ranges: [{ start: 21, end: 26 }] }
  const cutIt = { id: 'c', kind: 'cut', media: 'm1', label: 'c', detail: '', ranges: [{ start: 20, end: 30 }] }
  assert.equal(laneItems(applyChanges(base(), [hook]), 't1', 'video')[0].length, 5)
  assert.equal(laneItems(applyChanges(base(), [hook, cutIt]), 't1', 'video')[0].start, 0)
  assert.equal(laneItems(applyChanges(base(), [hook, cutIt]), 't1', 'video').reduce((sum, clip) => sum + clip.length, 0), 50, 'no hook, only the cut')
})

test('a request is about the media the person pointed at, else the one under the playhead, else the first with words', () => {
  let doc = base()
  const second = addMedia(doc, { ...video, path: 'C:/b.mp4', name: 'b.mp4', transcript: [cue(0, 2, 'second')] })
  doc = placeMedia(second.doc, second.id, { track: 't1', start: 100 }).doc
  assert.equal(targetMedia(doc, { time: 120 }).id, 'm2')
  assert.equal(targetMedia(doc, { time: 5 }).id, 'm1')
  assert.equal(targetMedia(doc, { media: 'm2', time: 5 }).id, 'm2')
  assert.equal(targetMedia(doc, { time: 500 }).id, 'm1')
  assert.equal(targetMedia(setMediaTranscript(base(), 'm1', []), { time: 0 }).id, 'm1', 'with no words anywhere it still names the video')
  assert.equal(targetMedia(newEdit({ id: 'x', name: 'x', now: 1 }), { time: 0 }), undefined)
})

test('jobs never wait for each other to be added, and run one after another', async () => {
  const log = []
  const gates = []
  const queue = new JobQueue(
    job => new Promise((resolve, reject) => { log.push(`start ${job.label}`); gates.push({ resolve, reject, job }) }),
    () => {}, job => log.push(`stop ${job.label}`))
  const a = queue.add('e', 'a')
  const b = queue.add('e', 'b')
  const c = queue.add('e', 'c')
  queue.record('e', 'offline', 'instant')
  await Promise.resolve()
  assert.deepEqual(queue.list.map(job => job.status), ['running', 'queued', 'queued', 'done'], 'an instant job does not wait')
  assert.deepEqual(log, ['start a'])
  gates[0].resolve('A')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(queue.list.find(job => job.id === a).result, 'A')
  assert.deepEqual(log, ['start a', 'start b'])
  queue.stop(c)
  assert.equal(queue.list.find(job => job.id === c).status, 'stopped', 'a waiting job is dropped')
  queue.stop(b)
  assert.deepEqual(log.slice(-1), ['stop b'], 'a running job is asked to stop')
  gates[1].resolve('late')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(queue.list.find(job => job.id === b).status, 'stopped', 'a late answer to a stopped job is ignored')
  assert.equal(log.includes('start c'), false)
  const d = queue.add('e', 'd')
  await new Promise(resolve => setTimeout(resolve, 0))
  gates[2].reject('boom')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual([queue.list.find(job => job.id === d).status, queue.list.find(job => job.id === d).error], ['failed', 'boom'])
  queue.dismiss(d)
  assert.equal(queue.list.some(job => job.id === d), false)
})

test('the answer format the assistant is held to allows exactly the operations the prompt describes', () => {
  const rust = readFileSync(new URL('../src-tauri/src/agents.rs', import.meta.url), 'utf8')
  const schema = JSON.parse(rust.match(/const ASSIST_SCHEMA: &str = r#"(.*?)"#;/)[1])
  const allowed = schema.properties.ops.items.anyOf.map(shape => shape.properties)
  assert.deepEqual(allowed.map(shape => shape.op.enum[0]).sort(), [...assistOps].sort())
  const kinds = op => allowed.find(shape => shape.op.enum[0] === op).kind.enum
  assert.deepEqual([...kinds('effect')].sort(), EFFECTS.map(effect => effect.kind).sort())
  assert.deepEqual([...kinds('transition')].sort(), TRANSITIONS.map(transition => transition.kind).sort())
  const intro = assistIntro(lines)
  for (const op of assistOps) assert.ok(intro.includes(`{"op":"${op}"`), op)
  assert.match(intro, /- split\(/)
  assert.match(assistIntro([]), /\(no transcript\)/)
})

test('the whole transcript is read, footage by footage, and only a huge one is narrowed around the pointer', () => {
  const second = addMedia(base(), { ...video, path: 'C:/b.mp4', name: 'b.mp4', transcript: [cue(0, 2, 'second')] })
  const doc = placeMedia(second.doc, second.id, { track: 't1', start: 100 }).doc
  const all = assistLines(doc)
  assert.equal(all.lines.length, 7)
  assert.equal(all.lines.at(-1).media, 'm2')
  assert.equal(all.note, undefined)
  const some = assistLines(doc, { media: 'm1', time: 22 }, 100)
  assert.ok(some.lines.some(line => line.cue.start === 21))
  assert.ok(some.lines.length < 7)
  assert.match(some.note, /of 7 lines/)
  // A cut may not run from one footage into the next.
  assert.deepEqual(parseAssist(raw({ reply: '', ops: [op({ op: 'cut', start: 5, end: 6 })] }), all.lines).changes, [])
  assert.equal(parseAssist(raw({ reply: '', ops: [op({ op: 'text', line: 6, text: 'Hi' })] }), all.lines).changes[0].media, 'm2')
})

test('an action written as a caption is refused, and timeline actions land before the cuts move things', () => {
  const doc = base()
  const result = parseAssist(raw({ reply: 'Applied', ops: [
    { op: 'fix', line: 0, text: 'set-enhance(i1, on)', reason: '' },
    { op: 'cut', start: 0, end: 0, reason: '' },
    { op: 'action', id: 'add-text', args: [{ name: 'text', value: 'Point' }, { name: 'at', value: '15' }], reason: '' },
  ] }), lines, { doc, time: 0, selection: [] })
  assert.deepEqual(result.changes.map(change => change.kind), ['cut', 'actions'])
  assert.equal(result.skipped.length, 1)
  const next = applyChanges(doc, result.changes)
  assert.ok(next.items.some(item => item.kind === 'text' && item.text === 'Point'))
  assert.equal(next.items.filter(item => item.kind === 'clip').reduce((sum, item) => sum + item.length, 0), 56)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTIONS } from '../src/edit-actions.ts'
import { addMedia, addTrack, editDuration, newEdit, placeMedia, trackWords } from '../src/edit-doc.ts'
import { setProps } from '../src/edit-render.ts'
import { LEFT_OUT, readArgs, toolList } from '../src/agent-tools/catalog.ts'
import { checkEdit } from '../src/agent-tools/check.ts'
import { soundOffset, quietParts, STEP } from '../src/agent-tools/sound.ts'
import { findRetakes, removeRanges, spokenWords } from '../src/agent-tools/speech.ts'
import { createWorker, MAX_LOOKS, MAX_TOOL_CALLS } from '../src/agent-tools/worker.ts'

/** Words of `text` spoken from `at`, each 0.3 s with 0.1 s between; "|" is a pause of two seconds. */
function speak(text, at = 1) {
  const cues = []
  let words = []
  const flush = () => { if (words.length) cues.push({ start: words[0].start, end: words.at(-1).end, text: words.map(word => word.text).join(' '), words }); words = [] }
  for (const part of text.split(' ')) {
    if (part === '|') { flush(); at += 2; continue }
    words.push({ text: part, start: +at.toFixed(3), end: +(at + 0.3).toFixed(3) })
    at += 0.4
  }
  flush()
  return cues
}
/** Loud where words are, silent elsewhere. */
function soundOf(cues, duration) {
  const steps = new Uint8Array(Math.ceil(duration / STEP)).fill(1)
  for (const cue of cues) for (const word of cue.words) for (let at = Math.round(word.start / STEP); at < Math.round(word.end / STEP); at++) steps[at] = 180 + (at * 37) % 60
  return steps
}
const TALK = 'Welcome to the show | today we um build a tiny boat | today we build a tiny wooden boat | it floats well'
function talk(text = TALK, duration = 30) {
  const cues = speak(text)
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration, width: 1920, height: 1080, transcript: cues })
  return { doc: placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc, sound: soundOf(cues, duration) }
}
function working(doc, sound, more = {}) {
  const shown = []
  const notes = []
  const worker = createWorker({
    base: () => doc, time: 0, selection: [], pins: more.pins ?? [], planning: more.planning,
    helpers: { sound: async () => sound, show: draft => { if (more.taken?.()) return false; shown.push(draft); return true }, stopped: () => !!more.stopped?.(), remember: note => notes.push(note), look: more.look },
  })
  return { worker, shown, notes }
}
const said = doc => spokenWords(doc).map(word => word.text).join(' ')

test('every editor action is a tool with a checked description of what it takes', () => {
  const tools = toolList(true)
  const names = tools.map(tool => tool.name)
  assert.equal(new Set(names).size, names.length)
  for (const action of ACTIONS) assert.equal(names.includes(action.id), !LEFT_OUT.has(action.id), action.id)
  for (const tool of tools) {
    assert.match(tool.name, /^[a-z][a-z-]{1,40}$/)
    assert.ok(tool.description.length > 5)
    assert.equal(tool.inputSchema.additionalProperties, false)
  }
  assert.ok(!toolList(false).some(tool => tool.name === 'look-at'), 'pictures are only offered when allowed')
  assert.ok(JSON.stringify(tools).length < 77_000, 'the list stays small enough to send every time')
})

test('arguments are refused, never adjusted', () => {
  const schema = toolList(false).find(tool => tool.name === 'cut-quiet').inputSchema
  assert.throws(() => readArgs(schema, { longer: 900, reason: 'x' }), /longer/)
  assert.throws(() => readArgs(schema, { longer: 1 }), /reason/)
  assert.throws(() => readArgs(schema, { longer: 1, reason: 'x', pause: 2 }), /no argument “pause”/)
  assert.throws(() => readArgs(schema, { from: Infinity, reason: 'x' }), /number/)
  assert.deepEqual(readArgs(schema, { longer: '1.5', reason: 'x' }), { longer: 1.5, reason: 'x' })
})

test('words are cut by number, only when they are the words that were meant', async () => {
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  const refused = await worker.run('cut-words', { cuts: [{ from: 4, to: 10, first: 'today', last: 'boat' }], reason: 'said again' })
  assert.ok(refused.error, 'the words must be read first')
  assert.match((await worker.run('read-words', {})).text, /#4 today we um build #8 a tiny boat/)
  const wrong = await worker.run('cut-words', { cuts: [{ from: 5, to: 10, first: 'today', last: 'boat' }], reason: 'said again' })
  assert.match(wrong.text, /Word #5 is “we”/)
  assert.equal(shown.length, 0)
  const done = await worker.run('cut-words', { cuts: [{ from: 4, to: 10, first: 'today', last: 'boat' }], reason: 'said again' })
  assert.ok(!done.error, done.text)
  assert.equal(said(shown.at(-1)), 'Welcome to the show today we build a tiny wooden boat it floats well')
  assert.ok(editDuration(shown.at(-1)) < editDuration(doc) - 2.6)
  assert.match((await worker.run('cut-words', { cuts: [{ from: 0, to: 0, first: 'Welcome', last: 'Welcome' }], reason: 'x' })).text, /have moved/, 'old numbers are refused after a cut')
  assert.equal(worker.steps.length, 1)
  assert.equal(worker.steps[0].detail, 'said again')
  assert.deepEqual(checkEdit(shown.at(-1)).filter(problem => problem.kind === 'cut-word'), [])
})

test('cutting the first and last words leaves no wordless scraps behind', async () => {
  const { doc, sound } = talk('okay um | we build boats | still on', 9)
  const { worker, shown } = working(doc, sound)
  await worker.run('read-words', {})
  const done = await worker.run('cut-words', { cuts: [{ from: 0, to: 0, first: 'okay', last: 'okay' }, { from: 1, to: 1, first: 'um', last: 'um' }, { from: 5, to: 6, first: 'still', last: 'on' }], reason: 'not part of it' })
  assert.ok(!done.error, done.text)
  assert.equal(said(shown.at(-1)), 'we build boats')
  assert.equal(shown.at(-1).items.length, 1)
  // The plan was read by an earlier request, and its numbers still hold for the next one.
  const again = createWorker({ base: () => doc, time: 0, selection: [], pins: [], known: worker.reading, helpers: { sound: async () => sound, show: () => true, stopped: () => false, remember() {} } })
  assert.ok(!(await again.run('cut-words', { cuts: [{ from: 0, to: 1, first: 'okay', last: 'um' }], reason: 'x' })).error)
})

test('a cut lands in the quiet spot even when the word times are off', async () => {
  const { doc, sound } = talk('one two three four five six')
  // The recording is really 0.08 s later than the transcript says.
  const late = new Uint8Array(sound.length).fill(1)
  late.set(sound.subarray(0, sound.length - 4), 4)
  const { worker, shown } = working(doc, late)
  await worker.run('read-words', {})
  const done = await worker.run('cut-words', { cuts: [{ from: 2, to: 2, first: 'three', last: 'three' }], reason: 'x' })
  assert.ok(!done.error, done.text)
  const [before, after] = shown.at(-1).items.filter(item => item.kind === 'clip').sort((a, b) => a.start - b.start)
  assert.ok(late[Math.floor((before.sourceStart + before.length) / STEP + 1e-6)] <= 1, 'ends in silence')
  assert.ok(late[Math.floor(after.sourceStart / STEP + 1e-6)] <= 1, 'starts in silence')
})

test('quiet is measured, keeps every word, and gives up when something plays under the voice', async () => {
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  const done = await worker.run('cut-quiet', { longer: 0.8, keep: 0.3, reason: 'dead air' })
  assert.ok(!done.error, done.text)
  assert.equal(said(shown.at(-1)), said(doc))
  assert.equal(quietParts(shown.at(-1), new Map([['m1', sound]]), 0.8).parts.length, 0)
  const noisy = sound.map(step => Math.max(step, 120))
  const other = working(doc, noisy)
  const refused = await other.worker.run('cut-quiet', { reason: 'dead air' })
  assert.ok(refused.error)
  assert.match(refused.text, /Could not tell for m1/)
})

test('music plays on under a cut instead of jumping', () => {
  const { doc } = talk()
  const music = addMedia(doc, { kind: 'audio', path: 'C:/m.mp3', name: 'm.mp3', duration: 60, width: 0, height: 0 })
  const both = placeMedia(music.doc, music.id, { track: 't1', start: 2 }).doc
  const next = removeRanges(both, [{ start: 4, end: 6 }, { start: 10, end: 11 }])
  const beds = next.items.filter(item => item.kind === 'audio')
  assert.equal(beds.length, 1)
  assert.deepEqual([beds[0].start, beds[0].length, beds[0].sourceStart], [2, 57, 0])
  assert.equal(next.items.filter(item => item.kind === 'clip').length, 3)
})

test('sentences said again are found, and plain repetition is not', () => {
  const found = findRetakes(spokenWords(talk().doc))
  assert.equal(found.length, 1)
  assert.equal(found[0].earlier.from, 4)
  assert.equal(findRetakes(spokenWords(talk('very very good | we like boats | and they float').doc)).length, 0)
})

test('stepping back only takes back its own changes, and the person taking over ends the work', async () => {
  const { doc, sound } = talk()
  let taken = false
  const { worker, shown } = working(doc, sound, { taken: () => taken })
  assert.ok((await worker.run('step-back', {})).error)
  await worker.run('set-filter', { item: 'i1', name: 'Noir', reason: 'mood' })
  await worker.run('step-back', {})
  assert.equal(shown.at(-1), doc)
  assert.equal(worker.steps.length, 0)
  taken = true
  const refused = await worker.run('set-filter', { item: 'i1', name: 'Noir', reason: 'mood' })
  assert.ok(refused.error)
  assert.match(refused.text, /Stop here/)
  assert.equal(worker.steps.length, 0, 'what was not shown does not count as done')
  taken = false
  assert.ok((await worker.run('set-filter', { item: 'i1', name: 'Noir', reason: 'mood' })).error, 'it stays the person’s')
})

test('nothing is changed while planning, after stopping, on locks, or past the limit', async () => {
  const { doc, sound } = talk()
  const call = ['set-filter', { item: 'i1', name: 'Noir', reason: 'mood' }]
  for (const more of [{ planning: true }, { stopped: () => true }, { pins: ['Color'] }]) {
    const { worker, shown } = working(doc, sound, more)
    assert.ok((await worker.run(...call)).error)
    assert.equal(shown.length, 0)
  }
  const { worker } = working(doc, sound)
  for (let at = 0; at < MAX_TOOL_CALLS; at++) await worker.run('read-edit', { from: at / 100 })
  assert.match((await worker.run(...call)).text, /as many steps/)
})

test('several items change together or not at all, and a failure says so', async () => {
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  await worker.run('split', { item: 'i1', at: 5, reason: 'x' })
  const before = shown.length
  assert.match((await worker.run('set-filter', { items: ['i1', 'i99'], name: 'Noir', reason: 'x' })).text, /^Not done\. i99.*None of them/)
  assert.equal(shown.length, before)
  const done = await worker.run('set-filter', { items: ['i1', 'i2'], name: 'Noir', reason: 'x' })
  assert.ok(shown.at(-1).items.every(item => item.props.filter === 'Noir'))
  assert.match(done.text, /filter Noir/)
  assert.match((await worker.run('set-filter', { items: ['i1', 'i2'], name: 'Noir', reason: 'x' })).text, /^Not done/)
  assert.equal((await worker.run('read-item', { items: ['i1'] })).text.includes('Noir'), true)
})

test('calls run one after another and answer in order', async () => {
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  const answers = await Promise.all([
    worker.run('cut-quiet', { longer: 0.8, reason: 'x' }), worker.run('add-text', { text: 'Hello there', at: 1, length: 2, reason: 'x' }), worker.run('add-marker', { at: 2, reason: 'x' }),
  ])
  assert.deepEqual(answers.map(answer => !!answer.error), [false, false, false], answers.map(answer => answer.text).join('\n'))
  assert.equal(worker.steps.length, 3)
  assert.equal(shown.at(-1).markers.length, 1)
})

test('wording is corrected without touching the times around it, and a hook repeats the line', async () => {
  const { doc, sound } = talk('we bild boats here | they float')
  const { worker, shown } = working(doc, sound)
  await worker.run('read-words', {})
  const fixed = await worker.run('fix-words', { from: 1, to: 1, first: 'bild', last: 'bild', text: 'build', reason: 'typo' })
  assert.ok(!fixed.error, fixed.text)
  assert.equal(said(shown.at(-1)), 'we build boats here they float')
  assert.equal(trackWords(shown.at(-1), 't1')[2].start, trackWords(doc, 't1')[2].start)
  await worker.run('read-words', {})
  const hook = await worker.run('open-with', { from: 4, to: 5, first: 'they', last: 'float', reason: 'strong' })
  assert.ok(!hook.error, hook.text)
  assert.equal(said(shown.at(-1)), 'they float we build boats here they float')
})

test('the check sees what a person would', () => {
  const { doc } = talk()
  assert.deepEqual(checkEdit(doc), [])
  const kinds = next => [...new Set(checkEdit(next).map(problem => problem.kind))]
  const clip = doc.items[0]
  assert.deepEqual(kinds({ ...doc, items: [{ ...clip, sourceStart: 1.15, length: 20 }] }), ['cut-word'])
  assert.deepEqual(kinds({ ...doc, items: [clip, { ...clip, id: 'i2', start: 32, sourceStart: 0, length: 1 }] }), ['no-picture'])
  const words = (id, props, length = 3) => ({ id, track: 't1', kind: 'text', start: 1, length, text: 'A title for this', props })
  assert.deepEqual(kinds({ ...doc, items: [clip, words('i2', { size: 20 }, 0.5)] }), ['text-short'])
  assert.deepEqual(kinds({ ...doc, items: [clip, words('i2', { size: 20, y: 34 })] }), ['text-overlap'])
  assert.deepEqual(kinds({ ...doc, items: [clip, words('i2', { size: 120 })] }), ['text-wide'])
  assert.deepEqual(checkEdit(doc, new Map(), 10).map(problem => problem.kind), ['length'])
})

test('two recordings of one moment line up by sound, and strangers do not', async () => {
  const random = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const noise = (seed, seconds) => { const next = random(seed); let level = 0; return Uint8Array.from({ length: seconds / STEP }, (_, at) => { if (at % 12 === 0) level = next() * 200; return level + next() * 30 }) }
  const room = noise(7, 120)
  const other = room.slice(Math.round(12.4 / STEP), Math.round(80 / STEP)).map(step => step * 0.6)
  assert.ok(Math.abs(soundOffset(room, other) - 12.4) <= 0.021)
  assert.ok(Math.abs(soundOffset(other, room) + 12.4) <= 0.021)
  assert.equal(soundOffset(room, noise(99, 60)), null)

  let doc = newEdit({ id: 'e', name: 'E', now: 1 })
  for (const [name, duration] of [['a', 120], ['b', 60]]) doc = addMedia(doc, { kind: 'video', path: `C:/${name}.mp4`, name, duration, width: 1920, height: 1080 }).doc
  doc = placeMedia(doc, 'm1', { track: 't1', start: 0 }).doc
  const layer = addTrack(doc)
  doc = placeMedia(layer.doc, 'm2', { track: layer.id, start: 0 }).doc
  const shown = []
  const worker = createWorker({ base: () => doc, time: 0, selection: [], pins: [], helpers: { sound: async id => id === 'm1' ? room : other, show: draft => !!shown.push(draft), stopped: () => false, remember() {} } })
  const lined = await worker.run('line-up', { item: 'i2', with: 'i1', reason: 'second camera' })
  assert.ok(!lined.error, lined.text)
  const moved = shown.at(-1).items.find(item => item.id === 'i2')
  assert.ok(Math.abs(moved.start - 12.4) <= 0.021)
  assert.equal(moved.props.muted, true)
  const cut = await worker.run('switch-camera', { track: '1', from: 20, to: 30, reason: 'wide shot' })
  assert.ok(!cut.error, cut.text)
  const top = shown.at(-1).items.filter(item => item.track === layer.id)
  assert.ok(!top.some(item => item.start < 29.9 && item.start + item.length > 20.1))
  assert.equal(top.length, 2)
})

test('footage laid over the edit, layouts and copied looks end up where they should', async () => {
  let { doc, sound } = talk()
  const extra = addMedia(doc, { kind: 'video', path: 'C:/b.mp4', name: 'b.mp4', duration: 20, width: 1920, height: 1080 })
  const { worker, shown } = working(extra.doc, sound)
  const over = await worker.run('add-footage', { media: 'm2', at: 3, from: 5, length: 2, reason: 'show it' })
  assert.ok(!over.error, over.text)
  const laid = shown.at(-1).items.find(item => item.media === 'm2')
  assert.deepEqual([laid.start, laid.length, laid.sourceStart, laid.props.muted], [3, 2, 5, true])
  assert.notEqual(laid.track, 't1')
  assert.equal(new Set(shown.at(-1).items.map(item => item.id)).size, 2)
  assert.ok((await worker.run('add-footage', { media: 'm2', at: 3, from: 15, length: 20, reason: 'x' })).error)
  const stacked = await worker.run('arrange', { layout: 'stacked', first: 'i1', second: laid.id, reason: 'both' })
  assert.ok(!stacked.error, stacked.text)
  const [a, b] = shown.at(-1).items
  assert.deepEqual([a.props.y, b.props.y, a.props.fit], [-25, 25, true])
  // A 16:9 picture is 31.6% of a tall frame, so filling half of it takes 158%.
  assert.ok(Math.abs(a.props.scale - 158.02) < 0.1)
  await worker.run('set-filter', { item: 'i1', name: 'Noir', reason: 'x' })
  await worker.run('copy-look', { from: 'i1', items: [laid.id], what: 'colour', reason: 'match' })
  assert.equal(shown.at(-1).items[1].props.filter, 'Noir')
  assert.equal(shown.at(-1).items[1].props.y, 25, 'the framing is left alone')
})

test('pictures are capped and the same question twice is not answered twice', async () => {
  const { doc, sound } = talk()
  let drawn = 0
  const { worker } = working(doc, sound, { look: async (_, times) => { drawn += times.length; return { times, images: times.map(() => 'data:image/jpeg;base64,AA') } } })
  assert.equal((await worker.run('look-at', { times: [1, 2] })).images.length, 2)
  assert.match((await worker.run('look-at', { times: [1, 2] })).text, /Nothing has changed/)
  for (let at = 0; at < 12; at++) await worker.run('look-at', { times: [1, 2, 3, 4, 5, 6 + at] })
  assert.equal(drawn, MAX_LOOKS - (MAX_LOOKS - 2) % 6)
})

test('only new mistakes are brought up at the end', async () => {
  const { doc, sound } = talk()
  const { worker } = working(doc, sound)
  assert.deepEqual(await worker.unchecked(), [])
  await worker.run('add-text', { text: 'A title that is fairly long to read in no time', at: 1, length: 0.4, reason: 'x' })
  const left = await worker.unchecked()
  assert.ok(left.some(text => /takes about/.test(text)))
  assert.deepEqual(await worker.unchecked(), [], 'said once')
  assert.ok(setProps(doc, 'i1', { muted: true }) !== doc)
})

const { runWork } = await import('../src/agent-tools/run.ts')
const { asksToFinish, saysGo, workTurn } = await import('../src/agent-tools/prompt.ts')
const { addNote, notesFor, saveRun, cutOffRun, forgetRun } = await import('../src/agent-tools/keep.ts')
const { applyChanges } = await import('../src/edit-ai.ts')
const { settleChanges } = await import('../src/edit-ask.ts')
const { compileMix, JOIN_FADE } = await import('../src/edit-render.ts')
const { splitAt } = await import('../src/edit-doc.ts')

/** An assistant that follows a script: each message it gets makes it call tools, then speak. */
function scripted(turns, answers) {
  const sent = []
  const waiting = new Map()
  let next = 0
  return {
    sent, reply: (call, answer) => { answers?.push(answer); waiting.get(call)?.(answer) },
    async send(turn, report) {
      sent.push(turn)
      const { calls = [], say = '', fail } = turns[sent.length - 1] ?? {}
      for (const [name, args] of calls) {
        const call = ++next
        const done = new Promise(resolve => waiting.set(call, resolve))
        report({ kind: 'tool', call, name, args })
        await done
      }
      if (fail) throw fail
      report({ kind: 'restart' }); report({ kind: 'text', text: say })
      return say
    },
  }
}

test('a request runs tool by tool, and mistakes it made are sent back once', async () => {
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  const answers = []
  const agent = scripted([
    { calls: [['add-text', { text: 'Boats', at: 1, length: 0.4, reason: 'title' }]], say: 'Added a title.' },
    { calls: [['set-length', { item: 'i2', length: 4, reason: 'readable' }]], say: '**The title** is in and readable.' },
  ], answers)
  const seen = []
  let saves = 0
  const result = await runWork({ worker, first: 'go', send: agent.send, reply: agent.reply, progress: state => seen.push(state), saved: () => saves++, failed: () => false })
  assert.equal(agent.sent.length, 2, answers.map(answer => answer.text).join('\n'))
  assert.match(agent.sent[1], /to read/)
  assert.equal(result.reply, 'The title is in and readable.', 'without the marks the chat cannot show')
  assert.equal(result.changes.length, 2, answers.map(answer => answer.text).join('\n'))
  assert.equal(saves, 2)
  assert.equal(result.note, undefined)
  assert.ok(seen.some(state => state.steps.length === 1))
  assert.equal(applyChanges(doc, result.changes), shown.at(-1))
  assert.equal(settleChanges(doc, result.changes.slice(0, 1)).draft, shown[0], 'without the last step, the edit is as it was before it')
})

test('work that is done survives a failure, and a failure without work is one', async () => {
  const { doc, sound } = talk()
  const step = ['set-filter', { item: 'i1', name: 'Noir', reason: 'mood' }]
  const go = turns => { const { worker } = working(doc, sound); const agent = scripted(turns); return runWork({ worker, first: 'go', send: agent.send, reply: agent.reply, progress() {}, saved() {}, failed: () => false }) }
  const result = await go([{ calls: [step], fail: Error('gone') }])
  assert.equal(result.changes.length, 1)
  assert.match(result.note, /stopped before/)
  await assert.rejects(go([{ fail: Error('gone') }]), /gone/)
})

test('“go” starts a plan and other answers do not', () => {
  for (const yes of ['go', 'Go!', 'yes, go ahead', 'ok do it', 'Sounds good.']) assert.ok(saysGo(yes), yes)
  for (const no of ['go but skip the music', 'no', 'make it shorter', 'ok what about captions', '']) assert.ok(!saysGo(no), no)
})

test('asking to finish the video in so many words gets the plan, and more than that is read as asked', () => {
  for (const yes of ['Finish this video', 'finish it.', 'please finish my edit', 'Finish the video for me!']) assert.ok(asksToFinish(yes), yes)
  for (const no of ['finish this video with a fade', 'finish on the boat', 'finish']) assert.ok(!asksToFinish(no), no)
})

test('the request carries the timeline, notes and locks, and stays short on a huge edit', () => {
  const { doc } = talk()
  const turn = workTurn({ request: 'tighten\u0000 it', doc, time: 0, selection: [], notes: ['likes it calm'], locks: ['Music'], words: 'tiny boat' })
  for (const part of [/tighten\s+it/, /likes it calm/, /Music/, /tiny boat/, /i1 clip/, /cannot see/]) assert.match(turn, part)
  const many = { ...doc, items: Array.from({ length: 1000 }, (_, at) => ({ ...doc.items[0], id: `i${at + 1}`, start: at * 30 })) }
  assert.ok(workTurn({ request: 'x', doc: many, time: 0, selection: [] }).length < 25_000)
})

test('notes are kept per edit, and cut-off work comes back only onto the same edit', async () => {
  const data = new Map()
  const store = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) }
  for (let at = 0; at < 12; at++) addNote(store, 'e', `note ${at}`)
  addNote(store, 'other', 'theirs')
  assert.equal(notesFor(store, 'e').length, 8)
  assert.deepEqual(notesFor(store, 'other'), ['theirs'])
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  await worker.run('read-words', {})
  await worker.run('cut-words', { cuts: [{ from: 4, to: 10, first: 'today', last: 'boat' }], reason: 'x' })
  await worker.run('read-words', {})
  await worker.run('fix-words', { from: 0, to: 0, first: 'Welcome', last: 'Welcome', text: 'Hello', reason: 'x' })
  saveRun(store, worker.start, 'tighten', worker.steps)
  const back = cutOffRun(store, doc)
  assert.equal(back.steps, 2)
  assert.equal(said(back.draft), said(shown.at(-1)))
  assert.equal(cutOffRun(store, { ...doc, updatedAt: doc.updatedAt + 1 }), null)
  forgetRun(store)
  assert.equal(cutOffRun(store, doc), null)
})

test('a cut in the sound gets a tiny fade so it does not click, and a plain split does not', () => {
  const { doc } = talk()
  const split = splitAt(doc, 'i1', 10)
  assert.deepEqual(compileMix(split).map(sound => [sound.fadeIn, sound.fadeOut]), [[0, 0], [0, 0]])
  const cut = removeRanges(doc, [{ start: 10, end: 12 }])
  assert.deepEqual(compileMix(cut).map(sound => [sound.fadeIn, sound.fadeOut]), [[0, JOIN_FADE], [JOIN_FADE, 0]])
})

test('the assistant animates by moves and by the times of the edit', async () => {
  const { doc, sound } = talk()
  const { worker, shown } = working(doc, sound)
  assert.ok(!(await worker.run('add-text', { text: 'Big news', at: 0.5, length: 3, reason: 'title' })).error)
  const id = shown.at(-1).items.find(item => item.kind === 'text').id
  const title = () => shown.at(-1).items.find(item => item.id === id)
  const move = await worker.run('set-move', { item: id, when: 'arrive', move: 'Rise', by: 'Letter', at: 1.5, reason: 'on the word' })
  assert.ok(!move.error, move.text)
  assert.equal(title().props.moves.in.by, 'Letter')
  const changed = await worker.run('set-move', { item: id, when: 'arrive', strength: 80, reason: 'stronger' })
  assert.ok(!changed.error, changed.text)
  assert.deepEqual([title().props.moves.in.kind, title().props.moves.in.strength, title().props.moves.in.by], ['Rise', 80, 'Letter'])
  const keyed = await worker.run('set-keyframes', { item: id, property: 'x', keys: [{ at: 0.5, value: -20, ease: 'ease-out' }, { at: 2.5, value: '20' }], reason: 'drift' })
  assert.ok(!keyed.error, keyed.text)
  assert.deepEqual(title().props.keys.x, [{ at: 0, v: -20, curve: [0, 0, 0.58, 1] }, { at: 2, v: 20 }])
  for (const wrong of [{ property: 'x', keys: [{ at: 30, value: 1 }] }, { property: 'gain', keys: [] }, { property: 'color', keys: [{ at: 1, value: 'red' }] }, { property: 'opacity', keys: [{ at: 1, value: 300 }] }]) assert.ok((await worker.run('set-keyframes', { item: id, ...wrong, reason: 'no' })).error, JSON.stringify(wrong))
  assert.match((await worker.run('set-adjust', { item: id, property: 'x', value: 5, reason: 'left' })).text, /has keyframes/)
  assert.match((await worker.run('read-edit', {})).text, /arrives with Rise by letter, keyframes on x/)
  assert.ok(!(await worker.run('set-keyframes', { item: id, property: 'x', keys: [], reason: 'still' })).error)
  assert.equal(title().props.keys, undefined)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, placeMedia } from '../src/edit-doc.ts'
import { applyChanges } from '../src/edit-ai.ts'
import { askHistory, frameTimes, latestThought, readPartial, runAsk, settleChanges, soundNote } from '../src/edit-ask.ts'

function edit() {
  const added = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 60, width: 1920, height: 1080, transcript: [] })
  return placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
}
const cue = (start, end, text) => ({ start, end, text })
const lines = [cue(0, 4, 'one'), cue(5, 9, 'two'), cue(10, 30, 'three')].map(entry => ({ media: 'm1', cue: entry }))
const act = (id, args, reason = '') => ({ op: 'action', id, args: Object.entries(args).map(([name, value]) => ({ name, value: String(value) })), reason })
const clip = doc => doc.items.find(item => item.kind === 'clip')

test('an answer can be read while it is being written', () => {
  const full = JSON.stringify({ reply: 'Say "hi" {now} \u00e9', ops: [act('split', { at: 2 }, 'a } tricky ] "one"'), { op: 'cut', start: 0, end: 0, reason: '' }] })
  let most = 0
  for (let end = 0; end <= full.length; end++) {
    const { reply, ops } = readPartial(full.slice(0, end))
    assert.ok('Say "hi" {now} \u00e9'.startsWith(reply))
    assert.ok(ops.length >= most)
    most = ops.length
  }
  assert.equal(most, 2)
  assert.equal(readPartial('{"reply":"caf\\u00').reply, 'caf')
  assert.equal(readPartial('{"ops":[{"op":"cut"}],"reply":"x"}').ops.length, 0, 'an unusual order waits for the whole answer')
})

test('changes that cannot be done, repeat themselves or touch a lock are left out with a reason', () => {
  const base = edit()
  const change = (id, call) => ({ id, kind: 'actions', media: '', label: id, detail: '', calls: [call], time: 0 })
  const filter = change('look', { id: 'set-filter', args: { item: clip(base).id, name: 'Noir' } })
  const result = settleChanges(base, [filter, change('same', filter.calls[0]), change('gone', { id: 'delete', args: { item: 'i99' } })])
  assert.deepEqual(result.kept.map(entry => entry.id), ['look'])
  assert.equal(result.skipped.length, 1)
  assert.equal(result.same, 1)
  assert.match(settleChanges(base, [filter], ['Color']).skipped[0], /lock/)
})

function asked(chunks, extra = {}) {
  const staged = []
  const answers = Array.isArray(chunks[0]) ? chunks : [chunks]
  const problems = []
  const base = extra.base ?? edit()
  return {
    base, staged, problems,
    done: runAsk({
      lines, time: 0, selection: [], pins: [], progress() {},
      stage: (draft, live) => { staged.push({ draft, live }); return true },
      send: async (problem, report) => {
        problems.push(problem)
        const parts = answers.shift()
        report({ kind: 'restart' })
        for (const text of parts) report({ kind: 'text', text })
        return parts.join('')
      },
      ...extra, base: extra.current ?? (() => base),
    }),
  }
}
const pieces = (value, size = 25) => JSON.stringify(value).match(new RegExp(`.{1,${size}}`, 'gs'))

test('each finished operation is shown before the answer is complete', async () => {
  const base = edit()
  const ask = asked(pieces({ reply: 'Done.', ops: [act('set-filter', { item: clip(base).id, name: 'Noir' }), act('set-caption-style', { style: 'Minimal' })] }), { base })
  const result = await ask.done
  assert.equal(result.changes.length, 2)
  const live = ask.staged.filter(stage => stage.live)
  assert.equal(live.length, 2)
  assert.equal(clip(live[0].draft).props.filter, 'Noir')
  assert.equal(clip(live[0].draft).props.caption, undefined)
  assert.equal(ask.staged.at(-1).live, false)
  assert.equal(clip(ask.staged.at(-1).draft).props.caption, 'Minimal')
})

test('an unreadable answer is asked for once more', async () => {
  const good = pieces({ reply: 'ok', ops: [act('set-filter', { name: 'Noir' })] })
  const retry = asked([['nope'], good])
  assert.equal((await retry.done).changes.length, 1)
  assert.match(retry.problems[1], /return an answer/)
  await assert.rejects(asked([['nope'], ['nope']]).done, /return an answer/)
})

test('one look at the result can add a correction, timed on that result', async () => {
  const base = edit()
  const ask = asked(pieces({ reply: 'Cut.', ops: [{ op: 'cut', start: 0, end: 0, reason: '' }] }), {
    base,
    again: async draft => { assert.equal(clip(draft).length, 56); return { raw: JSON.stringify({ reply: 'And split.', ops: [act('split', { at: 50 })] }) } },
  })
  const result = await ask.done
  assert.equal(result.reply, 'Cut. And split.')
  const next = applyChanges(base, result.changes)
  assert.deepEqual(next.items.map(item => [item.start, item.length]), [[0, 50], [50, 6]])
  // Keeping or changing the preview during the look leaves the first answer as it was.
  const kept = asked(pieces({ reply: 'Cut.', ops: [{ op: 'cut', start: 0, end: 0, reason: '' }] }), {
    stage: (() => { let shown = 0; return (_, live) => live || ++shown === 1 })(),
    again: async () => ({ raw: JSON.stringify({ reply: 'And split.', ops: [act('split', { at: 50 })] }) }),
  })
  assert.equal((await kept.done).reply, 'Cut.')
  const failed = asked(pieces({ reply: 'Cut.', ops: [{ op: 'cut', start: 0, end: 0, reason: '' }] }), { again: async () => { throw Error('busy') } })
  assert.equal((await failed.done).changes.length, 1, 'a failed look keeps the first answer')
})

test('a second look neither repeats an edit nor hides what a lock refused', async () => {
  const filter = act('set-filter', { item: 'i1', name: 'Noir' }), title = act('add-text', { text: 'Hello', at: 1 })
  const locked = again => asked(pieces({ reply: 'Moody.', ops: [filter, title] }), {
    pins: ['Color'], again: async () => ({ raw: JSON.stringify({ reply: '', ops: again }) }),
  }).done
  for (const result of [await locked([filter, title]), await locked([filter, title, act('split', { at: 30 })])]) {
    assert.equal(result.changes.filter(change => /Add text/.test(change.label)).length, 1)
    assert.match(result.note, /^Left out: Set the colour filter: Noir/)
    assert.equal(result.note.match(/Noir/g).length, 1)
  }
})

test('an instruction that means nothing is reported rather than dropped', async () => {
  const { changes, note } = await asked(pieces({ reply: 'Done.', ops: [act('nonsense', { x: 1 }), { op: 'cut', start: 90, end: 91, reason: '' }] })).done
  assert.equal(changes.length, 0)
  assert.match(note, /^Left out: An action: .*; A cut: /)
})

test('earlier turns and measured sound are told in short', () => {
  assert.equal(askHistory([]), '')
  assert.match(askHistory([{ request: 'a', reply: 'b', steps: ['Cut'] }]), /Person: a\n {2}You: b \[Cut\]/)
  const peaks = Array.from({ length: 60 }, (_, at) => at >= 10 && at < 13 ? 0 : 200)
  assert.match(soundNote(edit(), { m1: peaks }), /quiet at 10.0-13.0 s/)
  assert.equal(soundNote(edit(), {}), '')
})

test('pictures are taken from each shot, or evenly when there are few or many', () => {
  const shots = count => Array.from({ length: count }, (_, at) => ({ kind: 'clip', start: at * 2, length: 2 }))
  assert.deepEqual(frameTimes(shots(3), 6), [1, 3, 5])
  assert.equal(frameTimes(shots(1), 60).length, 8)
  assert.equal(frameTimes(shots(40), 80).length, 8)
  assert.deepEqual(frameTimes([], 0), [])
})

test('what the assistant is working out is shown until it starts to write', async () => {
  const states = []
  const raw = JSON.stringify({ reply: 'Split.', ops: [act('split', { at: 2 })] })
  await asked([''], {
    progress: state => states.push(state),
    send: async (_, report) => {
      report({ kind: 'thinking' })
      report({ kind: 'thought', text: 'First.\n\nThen' })
      report({ kind: 'thought', text: ' this.' })
      report({ kind: 'restart' })
      report({ kind: 'text', text: raw })
      return raw
    },
    again: async (_, __, report) => { report({ kind: 'thought', text: 'Looks right.' }); return null },
  }).done
  assert.deepEqual(states.map(state => state.thought), ['', 'Then', 'Then this.', 'Then this.', '', undefined, 'Looks right.'])
  assert.deepEqual(states.at(-1).steps.length, 1)
  assert.equal(latestThought('x'.repeat(900)).length, 401)
})

test('an edit that changed during a long think still gets the answer', async () => {
  const before = edit(), after = { ...before, name: 'Renamed while it was thinking' }
  let now = before, shown = before
  const answer = pieces({ reply: 'ok', ops: [act('set-filter', { name: 'Noir' }), act('add-text', { text: 'Hi', at: 1 })] })
  const result = await asked(answer, {
    current: () => now,
    send: async (_, report) => { now = after; for (const text of answer) report({ kind: 'text', text }); return answer.join('') },
    stage: draft => { shown = draft; return true },
  }).done
  assert.equal(result.missed, undefined)
  assert.equal(shown.name, after.name)
  assert.equal(clip(shown).props.filter, 'Noir')
})

test('changes that could not be shown are handed over, never ticked off or dropped', async () => {
  const answer = pieces({ reply: 'ok', ops: [act('set-filter', { name: 'Noir' }), act('add-text', { text: 'Hi', at: 1 })] })
  const states = []
  const refused = await asked(answer, { stage: () => false, progress: state => states.push(state) }).done
  assert.equal(refused.changes.length, 2)
  assert.deepEqual(refused.missed, [])
  assert.ok(states.every(state => !state.steps.length))
  // Taken over after the first change: that one is named, so it is not done twice.
  let times = 0
  const taken = await asked(answer, { stage: () => ++times === 1 }).done
  assert.deepEqual(taken.missed, [taken.changes[0].label])
})

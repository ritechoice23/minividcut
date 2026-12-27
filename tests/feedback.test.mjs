import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { canSend, changeFeedback, clearFeedback, feedback, feedbackReport, issueDraft, MAX_ADDRESS, MAX_DETAILS, MAX_TITLE, newest, PASTE_HERE, readDraft, reportProblem, systemLine } from '../src/feedback.ts'

const bug = { id: 'an-id', kind: 'bug', title: ' Export stops & waits ', details: 'It stops at 90%.\nNothing else.', steps: '1. Export', includeSystem: true }
const system = 'MiniVidCut 2.6.0 on Windows'
const read = url => new URL(url).searchParams

test('a problem opens the matching GitHub form with every field filled', () => {
  const { url, copy } = issueDraft(bug, system)
  assert.ok(url.startsWith('https://github.com/ritechoice23/minividcut/issues/new?'))
  assert.equal(copy, undefined)
  assert.deepEqual(Object.fromEntries(read(url)), {
    template: 'bug_report.yml', title: 'Export stops & waits', details: 'It stops at 90%.\nNothing else.', steps: '1. Export', system,
  })
})

test('a feature request leaves out steps typed for a problem, and the system when unticked', () => {
  const query = read(issueDraft({ ...bug, kind: 'feature', includeSystem: false }, system).url)
  assert.equal(query.get('template'), 'feature_request.yml')
  assert.equal(query.has('steps'), false)
  assert.equal(query.has('system'), false)
})

test('text too long for an address is copied whole instead of being cut', () => {
  const details = 'word '.repeat(600).trim()
  const { url, copy } = issueDraft({ ...bug, details }, system)
  assert.ok(url.length <= MAX_ADDRESS)
  assert.equal(read(url).get('details'), PASTE_HERE)
  assert.ok(copy.startsWith(details))
  assert.ok(copy.endsWith('1. Export'))
})

test('the longest title fits in every script, even one cut through an emoji', () => {
  for (const title of ['字'.repeat(MAX_TITLE), 'ẹ'.repeat(MAX_TITLE), 'a' + '🎬'.repeat(MAX_TITLE)]) {
    const { url } = issueDraft({ ...bug, title, details: 'x'.repeat(5000) }, system)
    assert.ok(url.length <= MAX_ADDRESS, `${url.length}`)
  }
})

test('a title and a description are both needed', () => {
  assert.equal(canSend(bug), true)
  assert.equal(canSend({ ...bug, title: ' ' }), false)
  assert.equal(canSend({ ...bug, details: '\n' }), false)
})

test('clearing keeps the kind', () => {
  changeFeedback({ ...bug, kind: 'feature' })
  clearFeedback()
  const { id, ...rest } = feedback.getState()
  assert.ok(id)
  assert.deepEqual(rest, { kind: 'feature', title: '', details: '', steps: '', includeSystem: true })
})

test('the system line names the version and the system', () => {
  assert.equal(systemLine('2.6.0', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), system)
  assert.equal(systemLine('', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'MiniVidCut on macOS')
  assert.equal(systemLine('2.6.0', 'Mozilla/5.0 (X11; Linux x86_64)'), 'MiniVidCut 2.6.0 on Linux')
})

test('the GitHub forms have the fields the app fills', () => {
  for (const [file, ids] of [['bug_report', ['details', 'steps', 'system']], ['feature_request', ['details', 'system']]]) {
    const form = readFileSync(new URL(`../.github/ISSUE_TEMPLATE/${file}.yml`, import.meta.url), 'utf8')
    assert.deepEqual([...form.matchAll(/^ {4}id: (\w+)$/gm)].map(match => match[1]), ids)
  }
})

test('every change to the text is a new report, and sending again without one is not', () => {
  changeFeedback({ title: 'One' })
  const { id } = feedback.getState()
  assert.equal(feedbackReport(feedback.getState(), '').id, id)
  changeFeedback({ title: 'Two' })
  assert.notEqual(feedback.getState().id, id)
})

test('the worker is sent trimmed text, without steps for a feature', () => {
  assert.deepEqual(feedbackReport({ ...bug, kind: 'feature', includeSystem: false }, system), {
    id: 'an-id', kind: 'feature', title: 'Export stops & waits', details: 'It stops at 90%.\nNothing else.', steps: '', system: '',
  })
})

test('a report from the app keeps what was already typed', () => {
  changeFeedback({ kind: 'feature', title: 'Mine', details: 'Typed' })
  reportProblem('Recording problem', 'Recording check')
  const { kind, title, details } = feedback.getState()
  assert.deepEqual([kind, title, details], ['bug', 'Mine', 'Typed\n\nRecording check'])
})

test('a report added twice is there once', () => {
  changeFeedback({ title: '', details: '' })
  reportProblem('Problem', 'Same report')
  reportProblem('Problem', 'Same report')
  assert.equal(feedback.getState().details, 'Same report')
})

test('a report too long to send keeps the version and the latest problems', () => {
  const lines = Array.from({ length: 2000 }, (_, at) => `line ${at}`)
  const report = ['MiniVidCut 2.7.0 on windows', '', ...lines].join('\n')
  const cut = newest(report, MAX_DETAILS)
  assert.ok(cut.length <= MAX_DETAILS && cut.length > MAX_DETAILS - 100, `${cut.length}`)
  assert.ok(cut.startsWith('MiniVidCut 2.7.0 on windows\n'))
  assert.ok(cut.endsWith('line 1999'))
  assert.match(cut, /left out\]\nline \d+\n/)
  assert.equal(newest('short', 10), 'short')
  assert.equal(newest(report, -5), '')
})

test('unsent feedback comes back as it was, with the same id', () => {
  const draft = { ...bug, kind: 'feature' }
  assert.deepEqual(readDraft(JSON.stringify(draft)), draft)
})

test('kept feedback that cannot be read is an empty draft', () => {
  for (const text of [null, undefined, '', '{', '7', 'null', '{"title":5}']) {
    const { id, ...rest } = readDraft(text)
    assert.ok(id)
    assert.deepEqual(rest, { kind: 'bug', title: '', details: '', steps: '', includeSystem: true })
  }
})

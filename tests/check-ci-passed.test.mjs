import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ciVerdict, explain, waitForCi } from '../scripts/check-ci-passed.mjs'

const run = (conclusion, minute = 0, extra = {}) => ({
  event: 'push',
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  run_started_at: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
  html_url: `run-${minute}`,
  ...extra,
})

/** Answers each request with the next entry, and keeps giving the last one. Time passes only while waiting. */
function wait(answers, options) {
  let time = 0
  let asked = 0
  return waitForCi(async () => {
    const answer = answers[Math.min(asked++, answers.length - 1)]
    if (answer instanceof Error) throw answer
    return answer
  }, { now: () => time, sleep: async ms => { time += ms }, log: () => {}, ...options })
}

test('only a successful run passes', () => {
  assert.equal(ciVerdict([run('success')]).state, 'passed')
  for (const conclusion of ['failure', 'timed_out', 'startup_failure', 'action_required', 'skipped', 'neutral', 'stale']) {
    assert.equal(ciVerdict([run(conclusion)]).state, 'failed', conclusion)
  }
  assert.equal(ciVerdict([]).state, 'missing')
})

test('the run started last decides, and a cancelled one leaves the earlier result', () => {
  assert.equal(ciVerdict([run('failure', 1), run('success', 2)]).state, 'passed')
  assert.equal(ciVerdict([run('success', 1), run('failure', 2)]).state, 'failed')
  assert.equal(ciVerdict([run('success', 1), run('cancelled', 2)]).state, 'passed')
  assert.equal(ciVerdict([run('failure', 1), run('cancelled', 2)]).state, 'failed')
  assert.equal(ciVerdict([run('cancelled')]).state, 'cancelled')
  assert.equal(ciVerdict([run('success', 1), run(null, 2)]).state, 'running')
})

test('a pull request run does not count, and one started by hand does', () => {
  assert.equal(ciVerdict([run('success', 1, { event: 'pull_request' })]).state, 'missing')
  assert.equal(ciVerdict([run('success', 1, { event: 'workflow_dispatch' })]).state, 'passed')
})

test('waits for a run to appear and finish, through a failed request', async () => {
  assert.equal((await wait([[], [run(null)], new Error('offline'), [run('success')]])).state, 'passed')
  assert.equal((await wait([[run(null)], [run('failure')]])).state, 'failed')
})

test('running out of time is never a pass', async () => {
  assert.equal((await wait([[]])).state, 'missing')
  assert.equal((await wait([[run(null)]])).state, 'running')
  assert.equal((await wait([new Error('offline')])).state, 'unknown')
})

test('each refusal is one line, which a workflow error needs', () => {
  for (const state of ['failed', 'cancelled', 'missing', 'running', 'unknown']) {
    assert.match(explain({ state, url: 'u', reason: 'r' }), /^.*no release was made.*$/)
  }
})

test('the release job needs the CI check', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(workflow, /\n {2}release:\n {4}needs: \[build, checks\]\n/)
  assert.match(workflow, /\n {2}checks:\n[\s\S]*?node scripts\/check-ci-passed\.mjs/)
})

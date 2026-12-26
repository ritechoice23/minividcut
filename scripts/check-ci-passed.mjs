// Fails unless CI passed for a commit, so a release cannot be made from code whose checks failed.
// The tag is often pushed together with the commit, so this waits for a CI run that has not finished.
//
//   GITHUB_TOKEN=... node scripts/check-ci-passed.mjs --repository owner/name --commit <full sha>

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const MINUTE = 60_000

/**
 * What the CI runs of one commit say: `passed`, `failed`, `cancelled`, `running` or `missing`.
 * The run started last decides, and starting a run again counts. A cancelled run checked nothing, so
 * an earlier result stands. Pull request runs test a merge with main, not the commit itself.
 */
export function ciVerdict(runs) {
  const own = runs
    .filter(run => run.event === 'push' || run.event === 'workflow_dispatch')
    .sort((a, b) => Date.parse(b.run_started_at) - Date.parse(a.run_started_at))
  if (!own.length) return { state: 'missing' }
  const unfinished = own.find(run => run.status !== 'completed')
  if (unfinished) return { state: 'running', url: unfinished.html_url }
  const run = own.find(run => run.conclusion !== 'cancelled')
  if (!run) return { state: 'cancelled', url: own[0].html_url }
  return { state: run.conclusion === 'success' ? 'passed' : 'failed', url: run.html_url }
}

/** Asks `listRuns` until CI has a result. Returns the last verdict, which is unfinished if time ran out. */
export async function waitForCi(listRuns, {
  every = MINUTE / 2,
  appearWithin = 5 * MINUTE,
  finishWithin = 90 * MINUTE,
  now = Date.now,
  sleep = ms => new Promise(done => setTimeout(done, ms)),
  log = console.log,
} = {}) {
  const started = now()
  let last
  for (;;) {
    let verdict
    try {
      verdict = ciVerdict(await listRuns())
    } catch (error) {
      // One failed request must not stop a release, and must not let one through either.
      verdict = { state: 'unknown', reason: error.message }
    }
    if (['passed', 'failed', 'cancelled'].includes(verdict.state)) return verdict
    if (verdict.state !== last) log(verdict.state === 'running' ? `Waiting for CI to finish: ${verdict.url}` : verdict.state === 'missing' ? 'Waiting for CI to start.' : `Could not read the CI runs, trying again: ${verdict.reason}`)
    last = verdict.state
    if (now() - started >= (verdict.state === 'missing' ? appearWithin : finishWithin)) return verdict
    await sleep(every)
  }
}

export function explain({ state, url, reason }) {
  const again = 'then choose "Re-run failed jobs" on this release run. The installers are not built again.'
  if (state === 'failed') return `CI failed for this commit, so no release was made: ${url} If the code is at fault, fix it and release a new commit. If not, re-run CI, ${again}`
  if (state === 'cancelled') return `CI was cancelled for this commit, so no release was made: ${url} Re-run CI, ${again}`
  if (state === 'missing') return `CI never ran for this commit, so no release was made. Run it on the tag (Actions -> CI -> Run workflow), ${again}`
  if (state === 'running') return `CI is still running, so no release was made: ${url} Wait for it to pass, ${again}`
  return `The CI result could not be read, so no release was made: ${reason} Check that CI passed, ${again}`
}

async function main() {
  const option = name => {
    const index = process.argv.indexOf(`--${name}`)
    return index > -1 ? process.argv[index + 1] : undefined
  }
  const repository = option('repository')
  const commit = option('commit')
  if (!repository || !/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error('Give --repository owner/name and --commit with the full SHA.')
  const url = `${process.env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${commit}&per_page=100`
  const token = process.env.GITHUB_TOKEN
  const verdict = await waitForCi(async () => {
    const response = await fetch(url, {
      headers: { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) },
      signal: AbortSignal.timeout(MINUTE / 2),
    })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}.`)
    return (await response.json()).workflow_runs
  })
  if (verdict.state !== 'passed') {
    console.error(`::error title=CI has not passed::${explain(verdict)}`)
    process.exit(1)
  }
  console.log(`✔ CI passed for this commit: ${verdict.url}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()

// Files problem reports and feature requests from the app as GitHub issues, so the people
// who write them need no GitHub account. The token stays here and never reaches the app.
//
//   POST /issue   { id, kind, title, details, steps, system } -> 201 { number }
//
// Anyone can send here and the repository is public, so the text is shown as typed and can
// mention nobody, and both one address and everyone together have a limit.

// Only the worker and its Durable Object may be exported here. Cloudflare refuses anything else.
import { ALL, EACH, issue, LABELS } from './issue.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** After this long, a report that never finished may be tried again. */
const STUCK = 60_000
/** How long GitHub may take. Shorter than the app waits. */
const PATIENCE = 15_000

const MAX_BODY = 64 * 1024
const MAX = { title: 120, details: 10_000, steps: 5_000 }
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const SYSTEM = /^MiniVidCut( \d{1,3}\.\d{1,3}\.\d{1,3})? on (Windows|macOS|Linux|an unknown system)$/

const answer = (status, body) => new Response(body ? JSON.stringify(body) : null, {
  status,
  headers: { 'cache-control': 'no-store', ...(body ? { 'content-type': 'application/json' } : {}) },
})
const desk = (env, name) => env.DESK.get(env.DESK.idFromName(name))
const ask = (env, name, what, body) => desk(env, name).fetch(`https://desk/${what}`, { method: 'POST', body: JSON.stringify(body) })

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/issue') return answer(404)
    // A browser always says where it came from. The app is not a browser and says nothing.
    if (request.headers.get('Origin')) return answer(403)
    if (request.method !== 'POST') return answer(405)
    if (Number(request.headers.get('content-length')) > MAX_BODY) return answer(413)
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength > MAX_BODY) return answer(413)
    const report = read(bytes)
    if (!report) return answer(400)
    if (!env.GITHUB_TOKEN) return answer(503)

    const who = request.headers.get('CF-Connecting-IP')
    if (who && (await ask(env, `who:${who}`, 'spend', { limit: EACH, window: HOUR })).status !== 204) return answer(429)

    const begun = await ask(env, 'all', 'begin', { id: report.id })
    if (begun.status === 200) return answer(201, await begun.json())
    if (begun.status !== 204) return answer(begun.status)
    const number = await file(report, env)
    await ask(env, 'all', 'end', { id: report.id, number })
    return number ? answer(201, { number }) : answer(502)
  },
}

/** The report, or null when it is not one. */
function read(bytes) {
  let body
  try {
    body = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
  if (!body || typeof body !== 'object' || typeof body.id !== 'string' || !ID.test(body.id)) return null
  if (!Object.hasOwn(LABELS, body.kind)) return null
  const text = {}
  for (const [name, limit] of Object.entries(MAX)) {
    const value = body[name] ?? ''
    if (typeof value !== 'string') return null
    text[name] = clean(value)
    if (text[name].length > limit) return null
  }
  text.title = text.title.replace(/\s+/g, ' ')
  if (!text.title || !text.details) return null
  const system = typeof body.system === 'string' && SYSTEM.test(body.system) ? body.system : ''
  return { id: body.id, kind: body.kind, ...text, system }
}

/** Without control characters, or the ones that make text read in another order. */
const clean = text => text.replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim()

/** The new issue's number, or null. */
async function file(report, env) {
  try {
    const response = await fetch(`https://api.github.com/repos/${env.REPO}/issues`, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'content-type': 'application/json',
        'user-agent': 'minividcut-feedback',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify(issue(report)),
      signal: AbortSignal.timeout(PATIENCE),
    })
    if (response.status !== 201) return null
    const { number } = await response.json()
    return Number.isInteger(number) ? number : null
  } catch {
    return null
  }
}

/** Counts one address, or everyone. The one for everyone also remembers a day of reports. */
export class Desk {
  constructor(state) {
    this.state = state
  }

  async fetch(request) {
    const what = new URL(request.url).pathname.slice(1)
    const body = await request.json()
    // One at a time, or two requests could both read a count before either writes it.
    return this.state.blockConcurrencyWhile(async () => {
      if (what === 'spend') return this.spend(body)
      if (what === 'begin') return this.begin(body)
      if (what === 'end') return this.end(body)
      return new Response(null, { status: 404 })
    })
  }

  async spend({ limit, window }) {
    const now = Date.now()
    let seen = await this.state.storage.get('seen')
    if (!seen || now >= seen.until) seen = { count: 0, until: now + window }
    if (seen.count >= limit) return new Response(null, { status: 429 })
    await this.state.storage.put('seen', { ...seen, count: seen.count + 1 })
    await this.forget(seen.until)
    return new Response(null, { status: 204 })
  }

  /** 200 with the issue when this report was filed before, 204 to go ahead. */
  async begin({ id }) {
    const before = await this.state.storage.get(`report:${id}`)
    if (before?.number) return new Response(JSON.stringify({ number: before.number }), { status: 200 })
    if (before && Date.now() - before.at < STUCK) return new Response(null, { status: 409 })
    if (!before) {
      const spent = await this.spend({ limit: ALL, window: DAY })
      if (spent.status !== 204) return spent
    }
    await this.state.storage.put(`report:${id}`, { at: Date.now() })
    return new Response(null, { status: 204 })
  }

  /** Remembers the issue. A report GitHub did not take gives its place back. */
  async end({ id, number }) {
    if (number) {
      await this.state.storage.put(`report:${id}`, { at: Date.now(), number })
    } else {
      await this.state.storage.delete(`report:${id}`)
      const seen = await this.state.storage.get('seen')
      if (seen) await this.state.storage.put('seen', { ...seen, count: Math.max(0, seen.count - 1) })
    }
    return new Response(null, { status: 204 })
  }

  async forget(when) {
    if (!(await this.state.storage.getAlarm())) await this.state.storage.setAlarm(when)
  }

  async alarm() {
    await this.state.storage.deleteAll()
  }
}

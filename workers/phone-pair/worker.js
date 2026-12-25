// The mailbox that lets a phone and one computer agree on a WebRTC connection, and
// nothing else. It holds two short-lived sealed blobs, and for two minutes the key that a
// code stands for. The video goes straight across the Wi-Fi and never comes near here. It
// never learns who anyone is.
//
//   PUT  /r/:room/:slot   the offer, then the answer. Written once, 4 KB, two minutes
//   GET  /r/:room/:slot   held open until the other side writes, or 25 seconds
//   POST /code            { room, key } -> { code }, for a phone that cannot scan
//   GET  /c/:code         { room, key }
//
// The room and the key are made by the app. From 2.3.0 it asks for a six-digit code for every
// pairing, so the key is here for two minutes. Older versions ask only when somebody cannot scan.

/** How long a room lives once anything is written to it. */
const TTL = 120_000
/** How long a read waits for the other side before saying nothing is there. */
const HOLD = 25_000
/** An offer or an answer is about a kilobyte. */
const MAX_BODY = 4096
/** Six-digit codes to try before admitting the day is unusually busy. */
const TRIES = 10
/** Writes or code lookups allowed from one address in a window. */
const LIMIT = 60
const WINDOW = 600_000
const SITE = 'https://minividcut.zionstack.com'

const ROOM = /^[a-z2-7]{16}$/
const SLOT = /^[ab]$/
const CODE = /^[0-9]{6}$/

/** No store, ever, and the allow header only for a browser we know. */
const headers = (origin, type) => ({
  'cache-control': 'no-store',
  ...(type ? { 'content-type': type } : {}),
  ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
})

const sites = env => [env.SITE ?? SITE, ...(env.ALSO ? env.ALSO.split(' ').filter(Boolean) : [])]
const plain = (text, status, origin) => new Response(text, { status, headers: headers(origin, 'text/plain') })
const json = (body, origin) => new Response(JSON.stringify(body), { status: 200, headers: headers(origin, 'application/json') })
const box = (env, name) => env.MAILBOX.get(env.MAILBOX.idFromName(name))

export default {
  async fetch(request, env) {
    // A browser always says where it came from. The app is not a browser and says nothing.
    const origin = request.headers.get('Origin')
    if (origin && !sites(env).includes(origin)) return plain('Not for you', 403, null)
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...headers(origin),
          'access-control-allow-methods': 'GET, PUT, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '600',
        },
      })
    }
    const path = new URL(request.url).pathname.split('/').filter(Boolean)
    if (path[0] === 'r' && path.length === 3) return slot(request, env, path[1], path[2], origin)
    if (path[0] === 'code' && path.length === 1 && request.method === 'POST') return name(request, env, origin)
    if (path[0] === 'c' && path.length === 2 && request.method === 'GET') return find(request, env, path[1], origin)
    return plain('Not found', 404, origin)
  },
}

/** One half of a handshake, going in or coming out. */
async function slot(request, env, room, which, origin) {
  if (!ROOM.test(room) || !SLOT.test(which)) return plain('Bad name', 400, origin)
  const mailbox = box(env, `room:${room}`)
  if (request.method === 'GET') {
    const answer = await mailbox.fetch(`https://mailbox/get/${which}`)
    if (answer.status !== 200) return plain('Nothing there', 404, origin)
    return new Response(await answer.arrayBuffer(), { status: 200, headers: headers(origin, 'application/octet-stream') })
  }
  if (request.method !== 'PUT') return plain('Not found', 404, origin)
  const body = await request.arrayBuffer()
  if (!body.byteLength || body.byteLength > MAX_BODY) return plain('Wrong size', 413, origin)
  if (!(await spend(request, env))) return plain('Slow down', 429, origin)
  const answer = await mailbox.fetch(`https://mailbox/put/${which}`, { method: 'PUT', body })
  if (answer.status === 409) return plain('Already answered', 409, origin)
  return new Response(null, { status: 204, headers: headers(origin) })
}

/** A six-digit code for a phone that will not scan. The key is here so the digits can stand for it. */
async function name(request, env, origin) {
  const body = await request.json().catch(() => null)
  if (!body || !ROOM.test(body.room ?? '') || typeof body.key !== 'string' || !body.key || body.key.length > 64) {
    return plain('Bad room', 400, origin)
  }
  for (let i = 0; i < TRIES; i++) {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
    const answer = await box(env, `code:${code}`).fetch('https://mailbox/link', {
      method: 'POST',
      body: JSON.stringify({ room: body.room, key: body.key }),
    })
    if (answer.status === 204) return json({ code }, origin)
  }
  return plain('No code free', 503, origin)
}

/** What a six-digit code stands for. Readable until it expires, so a flaky phone may retry. */
async function find(request, env, code, origin) {
  if (!CODE.test(code)) return plain('Bad code', 400, origin)
  if (!(await spend(request, env))) return plain('Slow down', 429, origin)
  const answer = await box(env, `code:${code}`).fetch('https://mailbox/find')
  if (answer.status !== 200) return plain('No such code', 404, origin)
  return json(await answer.json(), origin)
}

/** Counts what one address is doing. Cloudflare always tells us; if nobody did, let it by. */
async function spend(request, env) {
  const who = request.headers.get('CF-Connecting-IP')
  if (!who) return true
  const answer = await box(env, `who:${who}`).fetch('https://mailbox/spend')
  return answer.status === 204
}

/** One room, one code or one address. Whichever it is, it forgets itself on the alarm. */
export class Mailbox {
  constructor(state, env) {
    this.state = state
    this.hold = Number(env?.HOLD ?? HOLD)
    this.waiting = new Map()
    this.taken = new Set()
  }

  async fetch(request) {
    const [what, which] = new URL(request.url).pathname.split('/').filter(Boolean)
    if (what === 'put') return this.write(which, await request.arrayBuffer())
    if (what === 'get') return this.read(which)
    if (what === 'link') return this.link(await request.json())
    if (what === 'find') return this.find()
    if (what === 'spend') return this.spend()
    return new Response(null, { status: 404 })
  }

  /** Written once, so a room cannot be hijacked by being answered twice. */
  async write(which, body) {
    if (this.taken.has(which)) return new Response(null, { status: 409 })
    this.taken.add(which)
    if (await this.state.storage.get(which)) return new Response(null, { status: 409 })
    await this.state.storage.put(which, body)
    await this.live()
    for (const wake of this.waiting.get(which) ?? []) wake()
    this.waiting.delete(which)
    return new Response(null, { status: 204 })
  }

  /** The other half, as soon as it arrives or when the hold runs out. */
  async read(which) {
    let body = await this.state.storage.get(which)
    if (!body) {
      await this.wait(which)
      body = await this.state.storage.get(which)
    }
    return body ? new Response(body, { status: 200 }) : new Response(null, { status: 404 })
  }

  wait(which) {
    return new Promise(resolve => {
      const wake = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        this.waiting.set(which, (this.waiting.get(which) ?? []).filter(other => other !== wake))
        resolve()
      }, this.hold)
      this.waiting.set(which, [...(this.waiting.get(which) ?? []), wake])
    })
  }

  async link(what) {
    if (await this.state.storage.get('room')) return new Response(null, { status: 409 })
    await this.state.storage.put('room', what.room)
    await this.state.storage.put('key', what.key)
    await this.live()
    return new Response(null, { status: 204 })
  }

  async find() {
    const room = await this.state.storage.get('room')
    if (!room) return new Response(null, { status: 404 })
    const key = await this.state.storage.get('key')
    return new Response(JSON.stringify({ room, key }), { status: 200, headers: { 'content-type': 'application/json' } })
  }

  async spend() {
    const now = Date.now()
    const seen = (await this.state.storage.get('seen')) ?? { count: 0, until: now + WINDOW }
    if (now > seen.until) {
      seen.count = 0
      seen.until = now + WINDOW
    }
    if (seen.count >= LIMIT) return new Response(null, { status: 429 })
    seen.count += 1
    await this.state.storage.put('seen', seen)
    await this.live(seen.until)
    return new Response(null, { status: 204 })
  }

  /** The first thing written decides when everything here disappears. */
  async live(when) {
    if (await this.state.storage.getAlarm()) return
    await this.state.storage.setAlarm(when ?? Date.now() + TTL)
  }

  async alarm() {
    await this.state.storage.deleteAll()
    this.taken.clear()
  }
}

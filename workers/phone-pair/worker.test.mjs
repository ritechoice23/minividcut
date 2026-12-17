import assert from 'node:assert/strict'
import test from 'node:test'
import worker, { Mailbox } from './worker.js'

const SITE = 'https://minividcut.zionstack.com'
const letters = 'abcdefghijklmnopqrstuvwxyz'
/** A room name the worker will accept: sixteen characters of base32. */
const room = (i = 0) => `aaaaaaaaaaaaaa${letters[Math.floor(i / 26) % 26]}${letters[i % 26]}`
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

/** What a Durable Object keeps, in a Map, with its alarm in a variable. */
function store() {
  const kept = new Map()
  let alarm = null
  return {
    kept,
    storage: {
      get: async key => kept.get(key),
      put: async (key, value) => void kept.set(key, value),
      delete: async key => void kept.delete(key),
      deleteAll: async () => {
        kept.clear()
        alarm = null
      },
      getAlarm: async () => alarm,
      setAlarm: async when => void (alarm = when),
    },
  }
}

/** The worker's view of its objects: one instance per name, reachable like a real stub. */
function world(extra = {}) {
  const made = new Map()
  const env = { HOLD: 40, ...extra }
  env.MAILBOX = {
    idFromName: name => name,
    get: name => {
      if (!made.has(name)) {
        const state = store()
        made.set(name, { state, mailbox: new Mailbox(state, env) })
      }
      const { mailbox } = made.get(name)
      return { fetch: (url, init) => mailbox.fetch(new Request(url, init)) }
    },
  }
  env.made = made
  return env
}

const ask = (env, path, init) => worker.fetch(new Request(`https://pair.example${path}`, init), env)
const put = (env, where, body, init = {}) => ask(env, where, { method: 'PUT', body, ...init })

test('a slot is written once and read back', async () => {
  const env = world()
  assert.equal((await put(env, `/r/${room()}/a`, 'an offer')).status, 204)
  const answer = await ask(env, `/r/${room()}/a`)
  assert.equal(answer.status, 200)
  assert.equal(await answer.text(), 'an offer')
})

test('a second write to a slot is refused, so a room cannot be answered twice', async () => {
  const env = world()
  assert.equal((await put(env, `/r/${room()}/b`, 'mine')).status, 204)
  assert.equal((await put(env, `/r/${room()}/b`, 'no, mine')).status, 409)
  assert.equal(await (await ask(env, `/r/${room()}/b`)).text(), 'mine')
})

test('a read waiting on an empty slot is answered the moment the other side writes', async () => {
  const env = world()
  const reading = ask(env, `/r/${room()}/b`)
  await delay(5)
  assert.equal((await put(env, `/r/${room()}/b`, 'the answer')).status, 204)
  const answer = await reading
  assert.equal(answer.status, 200)
  assert.equal(await answer.text(), 'the answer')
})

test('a read gives up after the hold and says nothing is there', async () => {
  const env = world()
  const started = Date.now()
  const answer = await ask(env, `/r/${room()}/a`)
  assert.equal(answer.status, 404)
  assert.ok(Date.now() - started >= 35, 'it answered before the hold was over')
})

test('a room forgets itself when its alarm goes off', async () => {
  const env = world()
  await put(env, `/r/${room()}/a`, 'an offer')
  const { state, mailbox } = env.made.get(`room:${room()}`)
  assert.ok(await state.storage.getAlarm(), 'the first write sets the alarm')
  await mailbox.alarm()
  assert.equal(state.kept.size, 0)
  assert.equal((await ask(env, `/r/${room()}/a`)).status, 404)
  assert.equal((await put(env, `/r/${room()}/a`, 'again')).status, 204)
})

test('a bad room, a bad slot and the wrong amount of body are all refused', async () => {
  const env = world()
  assert.equal((await ask(env, '/r/nope/a')).status, 400)
  assert.equal((await ask(env, `/r/${room()}/c`)).status, 400)
  assert.equal((await ask(env, `/r/${'A'.repeat(16)}/a`)).status, 400)
  assert.equal((await put(env, `/r/${room()}/a`, '')).status, 413)
  assert.equal((await put(env, `/r/${room()}/a`, 'x'.repeat(4097))).status, 413)
  assert.equal((await ask(env, `/r/${room()}/a`, { method: 'DELETE' })).status, 404)
  assert.equal((await ask(env, '/nothing/here')).status, 404)
})

test('a six-digit code stands for a room and its key', async () => {
  const env = world()
  const made = await ask(env, '/code', { method: 'POST', body: JSON.stringify({ room: room(), key: 'a-key' }) })
  assert.equal(made.status, 200)
  const { code } = await made.json()
  assert.match(code, /^[0-9]{6}$/)
  const found = await ask(env, `/c/${code}`)
  assert.equal(found.status, 200)
  assert.deepEqual(await found.json(), { room: room(), key: 'a-key' })
  assert.equal((await ask(env, '/c/000000')).status, 404)
  assert.equal((await ask(env, '/c/nope')).status, 400)
})

test('a code already taken is never given away again', async () => {
  const env = world()
  const link = body => env.MAILBOX.get('code:123456').fetch('https://mailbox/link', { method: 'POST', body: JSON.stringify(body) })
  assert.equal((await link({ room: room(), key: 'first' })).status, 204)
  assert.equal((await link({ room: room(1), key: 'second' })).status, 409)
  assert.deepEqual(await (await ask(env, '/c/123456')).json(), { room: room(), key: 'first' })
})

test('a code is refused for anything that is not a room and a key', async () => {
  const env = world()
  const post = body => ask(env, '/code', { method: 'POST', body })
  assert.equal((await post('not json')).status, 400)
  assert.equal((await post(JSON.stringify({ room: 'nope', key: 'k' }))).status, 400)
  assert.equal((await post(JSON.stringify({ room: room() }))).status, 400)
  assert.equal((await post(JSON.stringify({ room: room(), key: 'x'.repeat(65) }))).status, 400)
})

test('only the site may ask from a browser, and it is told so', async () => {
  const env = world()
  const from = origin => ask(env, `/r/${room()}/a`, { headers: { Origin: origin } })
  assert.equal((await from('https://somewhere.else')).status, 403)
  const ours = await from(SITE)
  assert.equal(ours.headers.get('access-control-allow-origin'), SITE)
  assert.equal(ours.headers.get('cache-control'), 'no-store')
  const before = await ask(env, '/r/x/a', { method: 'OPTIONS', headers: { Origin: SITE } })
  assert.equal(before.status, 204)
  assert.equal(before.headers.get('access-control-allow-methods'), 'GET, PUT, POST, OPTIONS')
  // The app is not a browser. It sends no origin and is answered without the header.
  assert.equal((await ask(env, `/r/${room()}/a`)).headers.get('access-control-allow-origin'), null)
})

test('one address may only do so much', async () => {
  const env = world()
  const who = { 'CF-Connecting-IP': '203.0.113.7' }
  for (let i = 0; i < 60; i++) {
    assert.equal((await put(env, `/r/${room(i)}/a`, 'offer', { headers: who })).status, 204, `write ${i}`)
  }
  assert.equal((await put(env, `/r/${room(60)}/a`, 'offer', { headers: who })).status, 429)
  assert.equal((await ask(env, '/c/123456', { headers: who })).status, 429)
  // Somebody else is unaffected, and so is reading what is already there.
  assert.equal((await put(env, `/r/${room(61)}/a`, 'offer', { headers: { 'CF-Connecting-IP': '203.0.113.8' } })).status, 204)
  assert.equal((await ask(env, `/r/${room(0)}/a`, { headers: who })).status, 200)
})

import assert from 'node:assert/strict'
import test, { afterEach, beforeEach, mock } from 'node:test'
import { ALL, EACH, issue, literal } from './issue.js'
import worker, * as exported from './worker.js'

const { Desk } = exported

/** What a Durable Object keeps, in a Map, running one request at a time. */
function store() {
  const kept = new Map()
  let alarm = null
  let last = Promise.resolve()
  return {
    blockConcurrencyWhile: work => (last = last.then(work)),
    storage: {
      get: async key => kept.get(key),
      put: async (key, value) => void kept.set(key, value),
      delete: async key => void kept.delete(key),
      deleteAll: async () => { kept.clear(); alarm = null },
      getAlarm: async () => alarm,
      setAlarm: async when => void (alarm = when),
    },
  }
}

function world(extra = {}) {
  const made = new Map()
  return {
    REPO: 'someone/something', GITHUB_TOKEN: 'secret', made, ...extra,
    DESK: {
      idFromName: name => name,
      get: name => {
        if (!made.has(name)) made.set(name, new Desk(store()))
        return { fetch: (url, init) => made.get(name).fetch(new Request(url, init)) }
      },
    },
  }
}

const report = (change = {}) => ({
  id: crypto.randomUUID(), kind: 'bug', title: 'Export stops', details: 'It stops.', steps: '1. Export', system: 'MiniVidCut 2.6.0 on Windows', ...change,
})
const send = (env, body, headers = {}, method = 'POST') => worker.fetch(new Request('https://feedback.example/issue', {
  method, headers: { 'CF-Connecting-IP': '1.2.3.4', ...headers }, body: method === 'POST' ? typeof body === 'string' ? body : JSON.stringify(body) : undefined,
}), env)

let filed
let github
beforeEach(() => {
  filed = []
  github = async () => Response.json({ number: filed.length }, { status: 201 })
  mock.method(globalThis, 'fetch', async (url, init) => { filed.push({ url, init, body: JSON.parse(init.body) }); return github() })
})
afterEach(() => mock.restoreAll())

test('a report becomes an issue with its label, and the token stays in the header', async () => {
  const response = await send(world(), report())
  assert.equal(response.status, 201)
  assert.deepEqual(await response.json(), { number: 1 })
  const [{ url, init, body }] = filed
  assert.equal(url, 'https://api.github.com/repos/someone/something/issues')
  assert.equal(init.headers.authorization, 'Bearer secret')
  assert.deepEqual(body.labels, ['bug'])
  assert.match(body.body, /### Steps to make it happen again/)
  assert.match(body.body, /from MiniVidCut 2\.6\.0 on Windows/)
  assert.ok(!init.body.includes('secret') && !init.body.includes('1.2.3.4'))
})

test('a feature request has its own label and no steps', () => {
  const made = issue({ ...report(), kind: 'feature' })
  assert.deepEqual(made.labels, ['enhancement'])
  assert.doesNotMatch(made.body, /Steps/)
})

test('text cannot mention, refer, link or format', () => {
  const made = issue(report({ title: '@someone see #12', details: '@someone <img src=x> ![a](https://bad.example) other/repo#12 GH-7\n# Big\n    code\n```' }))
  assert.equal(made.title, '@\u200bsomeone see #\u200b12')
  for (const live of [/@\w/, /#\d/, /GH-\d/, /:\/\//, /(^|[^\\])[<![`]/m, /^# /m, /^ {4}/m]) assert.doesNotMatch(made.body, live)
  assert.equal(literal('1. a_b'), '1\\. a\\_b')
})

test('only real reports are taken', async () => {
  const env = world()
  for (const bad of ['not json', 'null', '[]', report({ id: 'x' }), report({ kind: 'toString' }), report({ title: ' ' }), report({ details: '' }), report({ title: 7 }), report({ title: 'a'.repeat(121) }), report({ details: 'a'.repeat(10_001) })]) {
    assert.equal((await send(env, bad)).status, 400)
  }
  assert.equal((await send(env, 'a'.repeat(70_000))).status, 413)
  assert.equal((await send(env, report(), { Origin: 'https://any.example' })).status, 403)
  assert.equal((await send(env, null, {}, 'GET')).status, 405)
  assert.equal(filed.length, 0)
})

test('a made-up system line is left out', async () => {
  await send(world(), report({ system: 'MiniVidCut on @someone' }))
  assert.doesNotMatch(filed[0].body.body, /someone/)
})

test('sending the same report again answers with the same issue', async () => {
  const env = world()
  const same = report()
  await send(env, same)
  const again = await send(env, same)
  assert.deepEqual([again.status, await again.json()], [201, { number: 1 }])
  assert.equal(filed.length, 1)
})

test('the same report twice at once is filed once', async () => {
  const env = world()
  const same = report()
  const statuses = (await Promise.all([send(env, same), send(env, same)])).map(response => response.status)
  assert.equal(filed.length, 1)
  assert.ok(statuses.includes(201) && statuses.every(status => status === 201 || status === 409))
})

test('one address has a limit that ends with the hour, and others are not held to it', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  try {
    const env = world()
    for (let i = 0; i < EACH; i++) assert.equal((await send(env, report())).status, 201)
    assert.equal((await send(env, report())).status, 429)
    assert.equal((await send(env, report(), { 'CF-Connecting-IP': '5.6.7.8' })).status, 201)
    mock.timers.tick(3_600_000)
    assert.equal((await send(env, report())).status, 201)
  } finally {
    mock.timers.reset()
  }
})

test('everyone together has a daily limit', async () => {
  const env = world()
  const statuses = await Promise.all(Array.from({ length: ALL + 3 }, (_, i) => send(env, report(), { 'CF-Connecting-IP': `10.0.0.${i}` }).then(response => response.status)))
  assert.equal(statuses.filter(status => status === 201).length, ALL)
  assert.equal(statuses.filter(status => status === 429).length, 3)
})

test('a report GitHub refuses can be sent again and does not use up the day', async () => {
  const env = world()
  const same = report()
  github = async () => new Response(null, { status: 401 })
  assert.equal((await send(env, same)).status, 502)
  assert.equal((await env.made.get('all').state.storage.get('seen')).count, 0)
  github = async () => { throw new TypeError('offline') }
  assert.equal((await send(env, same)).status, 502)
  github = async () => Response.json({ number: 9 }, { status: 201 })
  assert.equal((await send(env, same)).status, 201)
})

test('without a token nothing is taken', async () => {
  assert.equal((await send(world({ GITHUB_TOKEN: undefined }), report())).status, 503)
})

test('an address is forgotten when its alarm rings', async () => {
  const env = world()
  await send(env, report())
  const { state } = env.made.get('who:1.2.3.4')
  assert.ok(await state.storage.getAlarm())
  await env.made.get('who:1.2.3.4').alarm()
  assert.equal(await state.storage.get('seen'), undefined)
})

test('the worker exports only what Cloudflare accepts', () => {
  assert.deepEqual(Object.keys(exported).sort(), ['Desk', 'default'])
})

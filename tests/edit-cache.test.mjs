// E55 — derived analysis is reused when the question is the same, and measured
// again when the file, the span or the analyzer has changed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ANALYZERS, CACHE_BUDGET, cacheKey, cached, fingerprint, forgetMissing, readCached, writeCached } from '../src/edit-cache.ts'

function store() {
  const held = new Map()
  return {
    getItem: key => held.get(key) ?? null,
    setItem: (key, value) => held.set(key, value),
    get size() { return (held.get('minividcut.analysis.v1') ?? '').length },
    entries: () => JSON.parse(held.get('minividcut.analysis.v1') ?? '[]'),
  }
}

const talk = { path: '/talk.mp4', duration: 60, bytes: 1_000, modified: 10 }

test('the same stretch of the same file is measured once', async () => {
  const held = store()
  let runs = 0
  const measure = async () => { runs++; return { cuts: [1, 2, 3] } }
  const key = cacheKey('shots', talk, { start: 0, seconds: 30 })

  assert.deepEqual(await cached(held, key, measure), { cuts: [1, 2, 3] })
  assert.deepEqual(await cached(held, key, measure), { cuts: [1, 2, 3] })
  assert.equal(runs, 1)

  // A different span is a different question.
  await cached(held, cacheKey('shots', talk, { start: 30, seconds: 30 }), measure)
  assert.equal(runs, 2)
})

test('a file replaced in place is measured again, and one that only moved is too', () => {
  const sameLength = { ...talk, bytes: 2_000, modified: 99 }
  assert.notEqual(fingerprint(talk), fingerprint(sameLength))
  assert.notEqual(fingerprint(talk), fingerprint({ ...talk, path: '/moved/talk.mp4' }))
  assert.equal(fingerprint(talk), fingerprint({ ...talk }))

  // An older edit, saved before these were recorded, still gets a stable key.
  const older = { path: '/talk.mp4', duration: 60 }
  assert.equal(fingerprint(older), fingerprint({ ...older }))
  assert.notEqual(fingerprint(older), fingerprint(talk))
})

test('an answer from an older analyzer is never reused', () => {
  const held = store()
  const key = cacheKey('beats', talk)
  writeCached(held, key, [1, 2])
  assert.deepEqual(readCached(held, key), [1, 2])

  const newer = key.replace(`beats#${ANALYZERS.beats}#`, `beats#${ANALYZERS.beats + 1}#`)
  assert.equal(readCached(held, newer), undefined)
})

test('a measurement that fails or is cancelled leaves nothing behind', async () => {
  const held = store()
  const key = cacheKey('track', talk, { start: 0, seconds: 4 })
  await assert.rejects(cached(held, key, async () => { throw new Error('Canceled') }), /Canceled/)
  assert.equal(readCached(held, key), undefined)

  let runs = 0
  assert.equal(await cached(held, key, async () => { runs++; return 'measured' }), 'measured')
  assert.equal(runs, 1)
})

test('the store stays within its budget and keeps what was used most recently', () => {
  const held = store()
  const bulk = 'x'.repeat(20_000)
  for (let n = 0; n < 60; n++) writeCached(held, `shots#1#/file${n}.mp4|1|1|1#all`, bulk, n)
  assert.ok(held.size <= CACHE_BUDGET, `store grew to ${held.size}`)
  const kept = held.entries().map(entry => entry.key)
  assert.ok(kept.includes('shots#1#/file59.mp4|1|1|1#all'), 'the newest answer was dropped')
  assert.ok(!kept.includes('shots#1#/file0.mp4|1|1|1#all'), 'the oldest answer was kept')
})

test('reading an answer marks it as used, so it outlives older ones', () => {
  const held = store()
  const bulk = 'y'.repeat(20_000)
  for (let n = 0; n < 18; n++) writeCached(held, `shots#1#/f${n}.mp4|1|1|1#all`, bulk, n)
  readCached(held, 'shots#1#/f0.mp4|1|1|1#all', 1_000)
  for (let n = 18; n < 30; n++) writeCached(held, `shots#1#/f${n}.mp4|1|1|1#all`, bulk, n + 1_000)
  assert.ok(held.entries().some(entry => entry.key === 'shots#1#/f0.mp4|1|1|1#all'))
})

test('analysis of files an edit no longer holds is dropped, and the rest kept', () => {
  const held = store()
  const other = { path: '/gone.mp4', duration: 10, bytes: 5, modified: 5 }
  writeCached(held, cacheKey('shots', talk), 'keep')
  writeCached(held, cacheKey('shots', other), 'drop')
  forgetMissing(held, [talk])
  assert.equal(readCached(held, cacheKey('shots', talk)), 'keep')
  assert.equal(readCached(held, cacheKey('shots', other)), undefined)
})

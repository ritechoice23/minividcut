import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NO_CUTOUT, rank, readCutout, speed, suitability } from '../src/recording/cutoutModel.ts'
import { readPreferences, DEFAULTS } from '../src/recording/studio.ts'

const model = (id, change = {}) => ({
  id, name: id, tagline: '', kind: 'selfie', bytes: 1, installed: false, licence: 'MIT', copyleft: false,
  steadiness: 3, edges: 3, hair: 3, busy: 3, gpu: true, referenceMs: 20, width: 256, height: 144, ...change,
})
const overview = (models, recommended) => ({
  models, supported: true, runtimeInstalled: false, runtimeBytes: 1, cores: 8, accelerator: 'DirectML', accelerated: null, recommended,
})

test('the recommended model is always first, whatever the use', () => {
  const all = [model('fast', { referenceMs: 4, steadiness: 1 }), model('balanced'), model('steady', { steadiness: 5, copyleft: true })]
  for (const use of ['wall', 'busy', 'slow', 'best']) assert.equal(rank(overview(all, 'balanced'), use)[0].id, 'balanced')
})

test('a slow computer favours the light model and a plain wall favours the steady one', () => {
  const light = model('fast', { referenceMs: 3, steadiness: 2, edges: 2, hair: 1, busy: 1 })
  const calm = model('steady', { referenceMs: 60, steadiness: 5, edges: 4, hair: 3, busy: 3 })
  assert.ok(suitability(light, 'slow') > suitability(calm, 'slow'))
  assert.ok(suitability(calm, 'wall') > suitability(light, 'wall'))
})

test('a timing wins over the guess, and a slow one says so', () => {
  const info = model('balanced')
  assert.equal(speed(info, overview([info], 'balanced'), { id: 'balanced', processorMs: 120, cardMs: null, rate: 8 }).tone, 'poor')
  assert.equal(speed(info, overview([info], 'balanced'), { id: 'balanced', processorMs: 120, cardMs: 12, rate: 30 }).tone, 'good')
  assert.equal(speed(info, overview([info], 'balanced')).tone === 'poor', false)
})

test('a damaged background setting falls back to safe values', () => {
  assert.equal(readCutout('nope'), null)
  const read = readCutout({ mode: 'ai', backdrop: { kind: 'image', id: '../../etc' }, edge: 9, softness: 'x', key: [1, 2], tolerance: -3, model: 'A B', showMask: true })
  assert.equal(read.mode, 'ai')
  assert.deepEqual(read.backdrop, { kind: 'image', id: '' })
  assert.equal(read.edge, 1)
  assert.equal(read.softness, NO_CUTOUT.softness)
  assert.deepEqual(read.key, NO_CUTOUT.key)
  assert.equal(read.tolerance, 0)
  assert.equal(read.model, '')
  assert.equal(read.showMask, false)
})

test('background settings are remembered per device and survive a round trip', () => {
  const kept = { ...NO_CUTOUT, mode: 'key', backdrop: { kind: 'colour', colour: [10, 20, 30] } }
  const back = readPreferences(JSON.stringify({ ...DEFAULTS, cutouts: { cam1: kept, bad: 7 } }))
  assert.deepEqual(back.cutouts.cam1, kept)
  assert.equal('bad' in back.cutouts, false)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { deviceChecks, MASTER, readMaster, writeMaster } from '../src/edit-master.ts'
import { newEdit } from '../src/edit-doc.ts'
import { runAction, timelineSummary } from '../src/edit-actions.ts'

test('a master keeps to its limits', () => {
  assert.deepEqual(readMaster({ ...MASTER, other: 1 }), MASTER)
  for (const wrong of [null, {}, { ...MASTER, loudness: -5 }, { ...MASTER, even: NaN }, { ...MASTER, small: 101 }]) assert.equal(readMaster(wrong), undefined)
})
test('it is set, changed a part at a time and taken away as an action', () => {
  const ctx = doc => ({ doc, time: 0, selection: [] }), run = (doc, args) => runAction('set-master', ctx(doc), args).doc
  const on = run(newEdit({ id: 'e', name: 'A', now: 1 }), {})
  assert.deepEqual(on.master, MASTER)
  assert.match(timelineSummary(ctx(on)), /Mastered to -14 LUFS/)
  assert.deepEqual(run(on, { loudness: -16 }).master, { ...MASTER, loudness: -16 })
  assert.equal('master' in run(on, { on: false }), false)
  assert.throws(() => run(on, {}), /Nothing changed/)
  assert.throws(() => run(on, { even: 400 }))
})
test('measurements are told as what each device will do', () => {
  const good = { loudness: -14, mono: -14.2, phone: -18, left: -14, right: -14.3, peak: -1.5 }
  assert.ok(deviceChecks(good, -14).every(check => check.good))
  const bad = name => part => deviceChecks({ ...good, ...part }, -14).filter(check => !check.good).map(check => check.name).join() === name
  assert.ok(bad('Loudness')({ loudness: -16, mono: -16, phone: -20 }))
  assert.ok(bad('Peaks')({ peak: -0.2 }))
  assert.ok(bad('Phone speaker')({ phone: -30 }))
  assert.ok(bad('One speaker')({ mono: -22 }))
  assert.ok(bad('Earphones')({ right: null }))
  assert.equal(deviceChecks({ ...good, loudness: null }, -14).length, 1)
  assert.match(writeMaster({ ...good, phone: null }, -14), /Phone speaker: PROBLEM/)
})

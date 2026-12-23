import assert from 'node:assert/strict'
import test from 'node:test'
import { catchUp, cues, leadOf, loopDrift, nextTime } from '../src/edit-clock.ts'

const clip = (id, start, length, more = {}) => ({ id, kind: 'clip', track: 't1', media: 'm1', start, length, sourceStart: 10, effects: [], ...more })
const doc = items => ({ items, media: [{ id: 'm1', kind: 'video', duration: 100 }], tracks: [{ id: 't1' }] })

test('a small difference changes the speed a little, and only a big one jumps', () => {
  assert.deepEqual(catchUp(0.01, 1), { jump: false, speed: 1 })
  const behind = catchUp(-0.15, 1)
  assert.ok(!behind.jump && behind.speed > 1 && behind.speed <= 1.08)
  const ahead = catchUp(0.15, 2)
  assert.ok(!ahead.jump && ahead.speed < 2 && ahead.speed >= 1.84)
  assert.deepEqual(catchUp(-1, 1), { jump: true })
})

test('the clock waits for footage that is not ready and leans towards what it shows, never backwards', () => {
  assert.equal(nextTime(5, 0.016), 5.016)
  assert.equal(nextTime(5, 0.016, { ready: false, drift: 0, rate: 1 }), 5)
  const slow = nextTime(5, 0.016, { ready: true, drift: -0.02, rate: 1 })
  assert.ok(slow > 5 && slow < 5.016)
  assert.equal(nextTime(5, 0.016, { ready: true, drift: -0.3, rate: 1 }), 5)
  assert.equal(nextTime(5, 0.016, { ready: true, drift: -9, rate: 1 }), 5.016)
})

test('a slow start is absorbed without a jump', () => {
  // The player starts 200 ms late and then runs at its own steady pace.
  let clock = 0, player = 0, jumps = 0
  for (let ms = 0; ms < 3000; ms += 16) {
    const drift = player - clock
    const fix = catchUp(drift, 1)
    if (fix.jump) jumps++
    const running = ms >= 200
    clock = nextTime(clock, 0.016, { ready: running, drift, rate: 1 })
    if (running) player += 0.016 * (fix.jump ? 1 : fix.speed)
  }
  assert.equal(jumps, 0)
  assert.ok(Math.abs(player - clock) < 0.04)
})

test('a looped sound near its end is not taken for one that is far off', () => {
  assert.ok(Math.abs(loopDrift(0.02, 29.99, 30) - 0.03) < 1e-9)
  assert.equal(loopDrift(5, 4, 30), 1)
  assert.equal(loopDrift(20, 1, 0), 19)
})

test('pieces that begin soon wait at their first frame', () => {
  const edit = doc([clip('a', 0, 5), clip('b', 5, 5, { sourceStart: 40 }), clip('c', 10, 5), clip('r', 5, 2, { props: { reverse: true, rate: 2 } })])
  assert.deepEqual(cues(edit, 4), [{ id: 'b', source: 40 }, { id: 'r', source: 14 }])
  assert.deepEqual(cues(edit, 1), [])
})

test('the clock follows the clip that has been on longest and can play by itself', () => {
  const edit = doc([clip('cutaway', 2, 3), clip('talk', 0, 9), clip('still', 0, 20, { props: { freeze: true } })])
  assert.equal(leadOf(edit, 3).id, 'talk')
  assert.equal(leadOf(edit, 12), undefined)
})

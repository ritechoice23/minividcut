import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSchedule, dateString, describeSchedule, formatDay, formatWhen, parseDate, parseTime, publishAtIso, publishOrder, resizeTimes,
  scheduleProblem, tomorrow,
} from '../src/schedule.ts'

const base = { firstDate: '2026-12-01', times: ['18:00'], perDay: 1, shuffle: false, seed: 1 }
const local = (month, day, hours = 18, minutes = 0) => new Date(2026, month - 1, day, hours, minutes)
const label = dates => dates.map(date => formatWhen(date))

test('one clip a day goes out on consecutive days at the chosen time', () => {
  const dates = buildSchedule(4, base)
  assert.deepEqual(label(dates), ['Tue 1 Dec, 18:00', 'Wed 2 Dec, 18:00', 'Thu 3 Dec, 18:00', 'Fri 4 Dec, 18:00'])
})

test('twenty clips at two a day fill ten days, using each time of the day in order', () => {
  const dates = buildSchedule(20, { ...base, perDay: 2, times: ['18:00', '09:00'] })
  assert.equal(dates.length, 20)
  assert.deepEqual(label(dates.slice(0, 4)), ['Tue 1 Dec, 09:00', 'Tue 1 Dec, 18:00', 'Wed 2 Dec, 09:00', 'Wed 2 Dec, 18:00'], 'times are used earliest first')
  assert.equal(formatDay(dates[19]), 'Thu 10 Dec')
  assert.equal(new Set(dates.map(date => date.getTime())).size, 20, 'nobody shares a moment')
})

test('"all" publishes everything at the first time on the first day', () => {
  const dates = buildSchedule(5, { ...base, perDay: 'all', times: ['08:30', '18:00'] })
  assert.deepEqual(label(dates), Array(5).fill('Tue 1 Dec, 08:30'))
})

test('a last day with fewer clips than slots is fine', () => {
  const dates = buildSchedule(3, { ...base, perDay: 2, times: ['09:00', '18:00'] })
  assert.deepEqual(label(dates), ['Tue 1 Dec, 09:00', 'Tue 1 Dec, 18:00', 'Wed 2 Dec, 09:00'])
})

test('shuffling keeps every slot used exactly once, repeats for the same seed, and changes with another', () => {
  const plain = buildSchedule(8, base).map(date => date.getTime())
  const first = buildSchedule(8, { ...base, shuffle: true, seed: 7 }).map(date => date.getTime())
  const again = buildSchedule(8, { ...base, shuffle: true, seed: 7 }).map(date => date.getTime())
  const other = buildSchedule(8, { ...base, shuffle: true, seed: 8 }).map(date => date.getTime())
  assert.deepEqual(first, again)
  assert.deepEqual([...first].sort(), [...plain].sort(), 'same slots, different clips in them')
  assert.notDeepEqual(first, plain)
  assert.notDeepEqual(first, other)
  assert.deepEqual(publishOrder(5, false, 99), [0, 1, 2, 3, 4])
  assert.deepEqual([...publishOrder(30, true, 3)].sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i))
})

test('the slot stays on the same clock time across a daylight-saving change', () => {
  const dates = buildSchedule(200, { ...base, firstDate: '2026-03-01' })
  assert.ok(dates.every(date => date.getHours() === 18 && date.getMinutes() === 0))
})

test('unusable dates and times give no schedule and a clear reason', () => {
  const now = local(11, 29, 12)
  assert.deepEqual(buildSchedule(3, { ...base, firstDate: '' }), [])
  assert.deepEqual(buildSchedule(3, { ...base, firstDate: '2026-02-30' }), [])
  assert.deepEqual(buildSchedule(3, { ...base, times: ['25:00'] }), [])
  assert.deepEqual(buildSchedule(0, base), [])
  assert.equal(scheduleProblem([], { ...base, firstDate: '' }, now), 'Pick the first day.')
  assert.equal(scheduleProblem([], { ...base, times: [] }, now), 'Pick a time of day.')
  assert.match(scheduleProblem([], { ...base, perDay: 3, times: ['09:00'] }, now), /a time for each/)
})

test('the first video must be a few minutes ahead, and later ones may be any time after', () => {
  const now = local(12, 1, 17, 55)
  const early = buildSchedule(2, base)
  assert.match(scheduleProblem(early, base, now), /at least 10 minutes/)
  assert.equal(scheduleProblem(early, base, local(12, 1, 17, 49)), null)
  assert.equal(scheduleProblem(early, base, local(11, 28, 9)), null)
})

test('YouTube is sent the exact moment in UTC', () => {
  const when = new Date(Date.UTC(2026, 11, 1, 17, 0, 0))
  assert.equal(publishAtIso(when), '2026-12-01T17:00:00.000Z')
})

test('the footer describes the plan in one short line', () => {
  const two = { ...base, perDay: 2, times: ['18:00', '09:00'] }
  assert.equal(describeSchedule(buildSchedule(20, two), two), '2 per day from Tue 1 Dec to Thu 10 Dec, at 09:00 and 18:00')
  assert.equal(describeSchedule(buildSchedule(20, base), base), '1 per day from Tue 1 Dec to Sun 20 Dec, at 18:00')
  assert.equal(describeSchedule(buildSchedule(1, base), base), 'goes public Tue 1 Dec, 18:00')
  const all = { ...base, perDay: 'all' }
  assert.equal(describeSchedule(buildSchedule(6, all), all), 'all go public Tue 1 Dec, 18:00')
  assert.equal(describeSchedule([], base), '')
})

test('the number of daily times follows the number of videos a day, keeping what was typed', () => {
  assert.deepEqual(resizeTimes(['18:00'], 1), ['18:00'])
  assert.deepEqual(resizeTimes(['07:30'], 3), ['07:30', '09:00', '18:00'], 'new times are tidied into order')
  assert.deepEqual(resizeTimes(['20:00', '08:00'], 2), ['20:00', '08:00'], 'times already chosen are never reordered')
  assert.deepEqual(resizeTimes(['07:30', '12:00', '19:00'], 2), ['07:30', '12:00'])
  assert.deepEqual(resizeTimes(['bad', '18:00'], 2), ['09:00', '18:00'])
  assert.equal(resizeTimes([], 99).length, 10)
  assert.equal(resizeTimes([], 0).length, 1)
})

test('dates and times are parsed strictly', () => {
  assert.deepEqual(parseTime('09:05'), { hours: 9, minutes: 5 })
  assert.equal(parseTime('9:05'), null)
  assert.equal(parseTime('24:00'), null)
  assert.deepEqual(parseDate('2026-12-01'), { year: 2026, month: 12, day: 1 })
  assert.equal(parseDate('2026-12-32'), null)
  assert.equal(parseDate('01-12-2026'), null)
  assert.equal(tomorrow(new Date(2026, 11, 31, 23, 0)), '2027-01-01')
  assert.equal(dateString(new Date(2026, 0, 5)), '2026-01-05')
})

test('two videos in a day cannot share a time', () => {
  const now = local(11, 29, 12)
  const same = { ...base, perDay: 2, times: ['18:00', '18:00'] }
  assert.equal(scheduleProblem(buildSchedule(4, same), same, now), 'Each time of the day has to be different.')
  const fine = { ...base, perDay: 2, times: ['09:00', '18:00'] }
  assert.equal(scheduleProblem(buildSchedule(4, fine), fine, now), null)
  const all = { ...base, perDay: 'all', times: ['18:00', '18:00'] }
  assert.equal(scheduleProblem(buildSchedule(4, all), all, now), null, 'only the first time matters for "all at once"')
})

test('times a channel already has a video waiting for are found to the minute', async () => {
  const { takenSlots, takenWarning } = await import('../src/schedule.ts')
  const mine = [new Date('2030-01-02T18:00:00Z'), new Date('2030-01-03T18:00:00Z')]
  assert.deepEqual(takenSlots(mine, ['2030-01-02T18:00:30Z', '2030-01-09T18:00:00Z']).map(d => d.toISOString()), ['2030-01-02T18:00:00.000Z'])
  assert.deepEqual(takenSlots(mine, []), [])
  assert.deepEqual(takenSlots(mine, ['not a date']), [])
  assert.equal(takenWarning([]), '')
  assert.match(takenWarning(takenSlots(mine, ['2030-01-02T18:00:00Z'])), /already has a video going public/)
})

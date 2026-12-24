import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BATCH, filmQueue, filmStep, spreadOrder, stripShots } from '../src/edit-film.ts'

const strip = (over = {}) => ({ path: 'C:/talk.mp4', duration: 2010, from: 100, to: 140, width: 720, ...over })
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

test('zooming in shows finer moments, and nearby zoom levels share theirs', () => {
  const wide = stripShots(strip()), close = stripShots(strip({ from: 110, to: 115 }))
  assert.ok(wide[1].time - wide[0].time > close[1].time - close[0].time)
  const again = new Set(stripShots(strip({ width: 700 })).map(shot => shot.key))
  assert.ok(wide.some(shot => again.has(shot.key)))
  assert.equal(filmStep(4), 2)
  assert.equal(filmStep(0.01), 0.125)
})

test('every moment is inside the clip and the file, and a reversed clip runs backwards', () => {
  for (const shot of stripShots(strip({ from: 100.3, to: 100.7, width: 30 }))) assert.ok(shot.time >= 100.25 && shot.time <= 100.75)
  assert.ok(stripShots(strip({ from: 2000, to: 2010 })).every(shot => shot.time < 2010))
  const back = stripShots(strip({ reverse: true })).map(shot => shot.time)
  assert.deepEqual(back, [...back].sort((a, b) => b - a))
  assert.equal(stripShots(strip({ from: 5, to: 5, width: 300 })).every(shot => shot.time === 5), true, 'a held frame')
})

test('a strip fills evenly and names every place once', () => {
  for (const count of [1, 2, 7, 40]) assert.deepEqual([...spreadOrder(count)].sort((a, b) => a - b), Array.from({ length: count }, (_, at) => at))
  assert.equal(spreadOrder(9)[0], 4)
})

test('pictures show as each batch arrives, and what left the screen is not read', async () => {
  const asked = [], waiting = []
  let drawn = 0
  const film = filmQueue((_path, _length, times) => { asked.push(...times); return new Promise(done => waiting.push(() => done(times.map(time => `pic${time}`)))) }, () => drawn++)
  const first = stripShots(strip({ width: 72 * 20 })), second = stripShots(strip({ from: 900, to: 940 }))
  film.want(first)
  assert.equal(asked.length, BATCH)
  film.want(second)
  waiting.shift()(); await settle()
  assert.equal(drawn, 1)
  assert.equal(film.picture(first[0]), `pic${first[0].time}`)
  assert.ok(asked.slice(BATCH).every(time => time >= 900), 'the old view is dropped')
  while (waiting.length) { waiting.shift()(); await settle() }
  assert.ok(second.every(shot => film.picture(shot)))
  assert.equal(film.picture(first[10]), undefined)
  assert.ok(film.picture({ ...first[1], key: 'x', time: first[0].time + 0.3 }, 1), 'the closest one stands in')
})

test('a picture that could not be read is tried again, but not for ever', async () => {
  let calls = 0
  const film = filmQueue(async (_path, _length, times) => { calls++; if (calls === 1) throw Error('busy'); return times.map(() => calls === 2 ? '' : 'ok') }, () => {})
  const [shot] = stripShots(strip({ width: 60 }))
  film.want([shot]); await settle()
  assert.equal(film.picture(shot), 'ok')
  let tries = 0
  const broken = filmQueue(async () => { tries++; return [''] }, () => {})
  broken.want([shot]); await settle(); broken.want([shot]); await settle()
  assert.equal(tries, 3)
})

test('a file that shows no pictures says why, and can be tried again', async () => {
  let works = false
  const film = filmQueue(async (_path, _length, times) => { if (!works) throw 'FFmpeg is missing.'; return times.map(() => 'ok') }, () => {})
  const [shot] = stripShots(strip({ width: 60 }))
  film.want([shot]); await settle()
  assert.equal(film.trouble(shot.path), 'FFmpeg is missing.')
  works = true
  film.again(shot.path); await settle()
  assert.equal(film.picture(shot), 'ok')
  assert.equal(film.trouble(shot.path), undefined)
})

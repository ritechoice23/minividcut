import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseShots, estimateRequests, shotsToClips } from '../src/folder-shots.ts'

const m = (start, end, score, text = `t${start}`) => ({ start, end, text, cues: [], score })
const found = [
  { uuid: 'a', name: 'A', moments: [m(0, 10, 90), m(20, 30, 80), m(40, 50, 70)] },
  { uuid: 'b', name: 'B', moments: [m(5, 15, 95)] },
  { uuid: 'c', name: 'C', moments: [m(1, 9, 60)] },
]

test('best overall takes the highest scores from any video', () => {
  const picks = chooseShots(found, 3, 'best')
  assert.deepEqual(picks.map(pick => `${pick.uuid}${pick.shot.start}`), ['b5', 'a0', 'a20'])
})

test('even spread takes one from each video in turn', () => {
  const picks = chooseShots(found, 4, 'even')
  assert.deepEqual(picks.map(pick => pick.uuid), ['a', 'b', 'c', 'a'])
  assert.equal(chooseShots(found, 10, 'even').length, 5)
})

test('overlapping picks in one video are not both kept', () => {
  const picks = chooseShots([{ uuid: 'a', name: 'A', moments: [m(0, 10, 90), m(8, 18, 85), m(30, 40, 50)] }], 3, 'best')
  assert.deepEqual(picks.map(pick => pick.shot.start), [0, 30])
})

test('unscored picks still rank, after scored ones', () => {
  const picks = chooseShots([{ uuid: 'a', name: 'A', moments: [{ start: 0, end: 5, text: 'x', cues: [] }, m(10, 15, 10)] }], 2, 'best')
  assert.deepEqual(picks.map(pick => pick.shot.start), [10, 0])
})

test('shots become ordered clips inside the video, with the reason as description', () => {
  const clips = shotsToClips([
    { start: 50, end: 70, text: 'late', reason: 'why' }, { start: 5, end: 15, text: 'early' }, { start: 95, end: 130, text: 'past the end' },
    { start: 200, end: 210, text: 'outside' },
  ], 3, 100)
  assert.deepEqual(clips, [
    { id: 3, start: 5, end: 15 }, { id: 4, start: 50, end: 70, description: 'why' }, { id: 5, start: 95, end: 100 },
  ])
})

test('the request estimate counts one per window, at least one per video', () => {
  assert.equal(estimateRequests([600, 3600, 100], 2700), 4)
  assert.equal(estimateRequests([], 2700), 0)
})

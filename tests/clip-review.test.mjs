import assert from 'node:assert/strict'
import test from 'node:test'
import { clipReviewStatus, keptClipIds, reviewPosition } from '../src/clip-review.ts'

const clips = [
  { id: 7, reviewStatus: 'keep' },
  { id: 2, reviewStatus: 'skip' },
  { id: 12, reviewStatus: 'needs-edit' },
  { id: 4 },
]

test('resumes by clip identity after saving, reopening, and reordering a draft', () => {
  const draft = JSON.parse(JSON.stringify({ clips, reviewClipId: 12 }))
  draft.clips.reverse()
  assert.equal(reviewPosition(draft.clips, draft.reviewClipId), 1)
  assert.equal(draft.clips[1].reviewStatus, 'needs-edit')
})

test('starts on the first unreviewed clip when there is no surviving cursor', () => {
  assert.equal(reviewPosition(clips, undefined), 3)
  assert.equal(reviewPosition(clips, 99), 3)
  assert.equal(reviewPosition(clips.slice(0, 3), 99), 0)
  assert.equal(reviewPosition([], 99), -1)
})

test('legacy and invalid statuses are unreviewed, and only kept clips are preselected', () => {
  assert.equal(clipReviewStatus(undefined), undefined)
  assert.equal(clipReviewStatus('unknown'), undefined)
  assert.deepEqual([...keptClipIds([...clips, { id: 3, reviewStatus: 'keep' }])], [7, 3])
  assert.deepEqual([...keptClipIds(clips.slice(1))], [])
})

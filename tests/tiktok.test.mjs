import assert from 'node:assert/strict'
import test from 'node:test'
import { accountAsChannel, removeAccount, upsertAccount } from '../src/tiktok.ts'
import { tiktokMessage, uploadFailure } from '../src/youtube.ts'
import { exportPlan } from '../src/export-plan.ts'
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/preferences.ts'
import { beginBatch, restorableBatch, serializeBatch, publishReducer } from '../src/publish.ts'

const account = (id, name) => ({ id, name, avatar: null })

test('connecting the same TikTok account again updates it instead of adding a second one', () => {
  const one = upsertAccount([], account('-000a', 'A'))
  const two = upsertAccount(one, account('-000b', 'B'))
  assert.deepEqual(upsertAccount(two, account('-000a', 'A renamed')).map(item => item.name), ['A renamed', 'B'])
  assert.deepEqual(removeAccount(two, '-000a').map(item => item.id), ['-000b'])
  assert.deepEqual(accountAsChannel({ id: 'x', name: 'Moon', avatar: 'data:image/png;base64,AA' }), { id: 'x', title: 'Moon', handle: null, avatar: 'data:image/png;base64,AA' })
})

test('TikTok errors are explained in TikTok terms', () => {
  assert.equal(tiktokMessage('canceled'), '')
  assert.match(tiktokMessage('quota'), /wait in your inbox/)
  assert.match(tiktokMessage('reconnect'), /TikTok account/)
  assert.match(tiktokMessage(undefined), /reach TikTok/)
  assert.equal(tiktokMessage('Video is too long'), 'Video is too long')
  const quota = uploadFailure('quota', 'tiktok')
  assert.equal(quota.kind, 'quota')
  assert.match(quota.message, /TikTok/)
  assert.match(uploadFailure('quota').message, /YouTube/, 'YouTube keeps its own wording')
  assert.deepEqual(uploadFailure('canceled', 'tiktok'), { kind: 'canceled' })
  assert.equal(uploadFailure('reconnect', 'tiktok').kind, 'reconnect')
})

test('a TikTok plan says the clips arrive as drafts, with no privacy or schedule', () => {
  const plan = exportPlan({ clips: 2, duration: '1m', format: 'portrait', quality: 'compact', folder: null, upload: { channel: 'Moon', destination: 'tiktok', privacy: 'private', schedule: '' } })
  assert.match(plan.detail, /uploaded to Moon as a draft/)
  assert.doesNotMatch(plan.detail, /Private|private/)
  assert.equal(plan.action, 'Publish 2 clips')
})

test('the destination is remembered, safely, and starts as YouTube', () => {
  assert.equal(DEFAULT_PREFERENCES.publishTo, 'youtube')
  assert.equal(parsePreferences(JSON.stringify({ publishTo: 'tiktok' })).publishTo, 'tiktok')
  assert.equal(parsePreferences(JSON.stringify({ publishTo: 'myspace' })).publishTo, 'youtube')
  assert.equal(parsePreferences(JSON.stringify({ tiktokAccountId: '-000abc' })).tiktokAccountId, '-000abc')
  assert.equal(parsePreferences(JSON.stringify({ tiktokAccountId: '../evil' })).tiktokAccountId, '')
})

test('a queue remembers where it was going, and an older one was YouTube', () => {
  const plan = { destination: 'tiktok', channelId: '-000abc', privacy: 'private', madeForKids: false, clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null], staged: true, owners: [0], clipIds: [1] }
  const batch = publishReducer(beginBatch(plan), { type: 'saved', index: 0, path: 'C:\stage\a.mp4' })
  assert.equal(batch.destination, 'tiktok')
  assert.equal(restorableBatch(serializeBatch(batch)).destination, 'tiktok')
  const legacy = JSON.parse(serializeBatch(batch))
  delete legacy.destination
  assert.equal(restorableBatch(JSON.stringify(legacy)).destination, 'youtube')
})

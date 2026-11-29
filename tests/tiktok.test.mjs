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

test('the chosen accounts are remembered, safely, and older settings carry over', () => {
  assert.deepEqual(DEFAULT_PREFERENCES.publishTargets, [])
  assert.deepEqual(parsePreferences(JSON.stringify({ publishTargets: ['tiktok:-000abc', 'youtube:UCone', 'youtube:UCone'] })).publishTargets, ['tiktok:-000abc', 'youtube:UCone'])
  assert.deepEqual(parsePreferences(JSON.stringify({ publishTargets: ['myspace:x', 'tiktok:../evil', 7] })).publishTargets, [])
  assert.deepEqual(parsePreferences(JSON.stringify({ youtubeChannelId: 'UCold' })).publishTargets, ['youtube:UCold'], 'settings saved before several accounts could be chosen')
})

test('a queue remembers where it was going, and an older one was YouTube', () => {
  const plan = { targets: [{ destination: 'tiktok', channelId: '-000abc' }], privacy: 'private', madeForKids: false, clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null], staged: true, owners: [0], clipIds: [1] }
  const batch = publishReducer(beginBatch(plan), { type: 'saved', index: 0, path: 'C:\stage\a.mp4' })
  assert.equal(batch.units[0].destination, 'tiktok')
  assert.equal(restorableBatch(serializeBatch(batch)).units[0].destination, 'tiktok')
  const legacy = JSON.parse(serializeBatch(batch))
  delete legacy.units[0].destination
  delete legacy.units[0].channelId
  delete legacy.units[0].file
  legacy.channelId = 'UCold'
  const restored = restorableBatch(JSON.stringify(legacy))
  assert.equal(restored.units[0].destination, 'youtube')
  assert.equal(restored.units[0].channelId, 'UCold')
})

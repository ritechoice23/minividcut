import assert from 'node:assert/strict'
import test from 'node:test'
import { accountAsChannel, removeAccount, upsertAccounts } from '../src/meta.ts'
import { metaMessage, uploadFailure } from '../src/youtube.ts'
import { exportPlan } from '../src/export-plan.ts'
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/preferences.ts'
import { arrivedText, beginBatch, nextUploads, pauseKey, postCaption, publishReducer, restorableBatch, serializeBatch, serviceNames } from '../src/publish.ts'

const page = (id, name) => ({ id, name, kind: 'facebook', pageId: id, handle: null, avatar: null })
const instagram = (id, name, pageId) => ({ id, name, kind: 'instagram', pageId, handle: '@' + name.toLowerCase(), avatar: null })

test('connecting again updates the accounts it already had and adds the new ones', () => {
  const first = upsertAccounts([], [page('100', 'Moon'), instagram('900', 'Moon', '100')])
  const again = upsertAccounts(first, [page('100', 'Moon renamed'), page('200', 'Sun')])
  assert.deepEqual(again.map(item => [item.id, item.name]), [['100', 'Moon renamed'], ['900', 'Moon'], ['200', 'Sun']])
  assert.deepEqual(removeAccount(again, '100').map(item => item.id), ['900', '200'])
  assert.deepEqual(accountAsChannel(instagram('900', 'Moon', '100')), { id: '900', title: 'Moon', handle: '@moon', avatar: null })
})

test('Facebook and Instagram errors are explained in their own terms', () => {
  assert.equal(metaMessage('canceled'), '')
  assert.match(metaMessage('quota', 'instagram'), /Instagram has reached the daily limit/)
  assert.match(metaMessage('quota', 'facebook'), /Facebook has reached the daily limit/)
  assert.match(metaMessage('reconnect', 'instagram'), /Instagram account/)
  assert.match(metaMessage(undefined, 'instagram'), /reach Instagram/)
  assert.equal(metaMessage('The video is too long', 'facebook'), 'The video is too long')
  assert.deepEqual(uploadFailure('canceled', 'instagram'), { kind: 'canceled' })
  assert.equal(uploadFailure('reconnect', 'facebook').kind, 'reconnect')
  const quota = uploadFailure('quota', 'instagram')
  assert.equal(quota.kind, 'quota')
  assert.match(quota.message, /Instagram/)
  assert.match(uploadFailure('quota').message, /YouTube/, 'YouTube keeps its own wording')
  assert.match(uploadFailure('quota', 'tiktok').message, /TikTok/, 'and so does TikTok')
})

test('the services in a batch are listed in a fixed, readable order', () => {
  assert.equal(serviceNames([]), '')
  assert.equal(serviceNames(['instagram']), 'Instagram')
  assert.equal(serviceNames(['instagram', 'youtube']), 'YouTube and Instagram')
  assert.equal(serviceNames(['facebook', 'instagram', 'tiktok', 'youtube']), 'YouTube, TikTok, Facebook and Instagram')
  assert.equal(arrivedText('tiktok'), 'in TikTok drafts')
  assert.equal(arrivedText('facebook'), 'on Facebook')
})

test('a Reel’s caption is the title then the description, and never passes Instagram’s limit', () => {
  assert.equal(postCaption('Moon', 'A night walk.'), 'Moon\n\nA night walk.')
  assert.equal(postCaption('Moon', '   '), 'Moon')
  assert.equal(postCaption('', 'Only words'), 'Only words')
  assert.equal(postCaption('', ''), '')
  const long = postCaption('T', 'x'.repeat(5000))
  assert.equal(Array.from(long).length, 2200)
  assert.equal(Array.from(postCaption('', '🌙'.repeat(3000))).length, 2200, 'counted in characters, so an emoji is never cut in half')
})

test('a Facebook or Instagram plan says the clips are published as Reels, with no privacy', () => {
  const plan = exportPlan({ clips: 2, duration: '1m', format: 'portrait', quality: 'compact', folder: null, upload: { channel: 'Moon', destination: 'instagram', privacy: 'private', schedule: '' } })
  assert.match(plan.detail, /uploaded to Moon as a Reel/)
  assert.doesNotMatch(plan.detail, /private/i)
  assert.equal(plan.action, 'Publish 2 clips')
  assert.match(exportPlan({ clips: 1, duration: '1m', format: 'portrait', quality: 'compact', folder: null, upload: { channel: '', destination: 'facebook', privacy: 'public', schedule: '' } }).detail, /uploaded to Facebook as a Reel/)
})

test('Facebook and Instagram accounts can be chosen and remembered, safely', () => {
  assert.deepEqual(DEFAULT_PREFERENCES.publishTargets, [])
  assert.deepEqual(parsePreferences(JSON.stringify({ publishTargets: ['facebook:100', 'instagram:900', 'instagram:900', 'myspace:1', 'instagram:../x'] })).publishTargets, ['facebook:100', 'instagram:900'])
})

test('one account’s daily limit holds only that account, but YouTube’s holds every channel', () => {
  assert.equal(pauseKey({ destination: 'youtube', channelId: 'UC1' }), 'youtube')
  assert.equal(pauseKey({ destination: 'youtube', channelId: 'UC2' }), 'youtube')
  assert.equal(pauseKey({ destination: 'instagram', channelId: '900' }), 'instagram:900')
  assert.notEqual(pauseKey({ destination: 'instagram', channelId: '900' }), pauseKey({ destination: 'facebook', channelId: '100' }))

  const plan = { targets: [{ destination: 'instagram', channelId: '900' }, { destination: 'facebook', channelId: '100' }], privacy: 'private', madeForKids: false, clipTitles: ['A'], clipDescriptions: ['d'], clipPublishAt: ['2030-01-01T10:00:00Z'], staged: false, owners: [0], clipIds: [1] }
  let batch = beginBatch(plan)
  assert.deepEqual(batch.units.map(unit => unit.publishAt), [null, '2030-01-01T10:00:00Z'], 'Instagram cannot schedule, but a Facebook Page can')
  batch = publishReducer(batch, { type: 'saved', index: 0, path: 'C:\\clips\\a.mp4' })
  assert.deepEqual(nextUploads(batch), [0, 1], 'both accounts pick the file up at once')
  batch = publishReducer(batch, { type: 'start', index: 0 })
  batch = publishReducer(batch, { type: 'failed', index: 0, failure: { kind: 'quota', message: 'limit' } })
  assert.deepEqual(Object.keys(batch.pauses), ['instagram:900'])
  assert.deepEqual(nextUploads(batch), [1], 'Facebook carries on while Instagram is on hold')
})

test('a queue headed for Instagram is remembered and restored', () => {
  const plan = { targets: [{ destination: 'instagram', channelId: '900' }], privacy: 'private', madeForKids: false, clipTitles: ['A'], clipDescriptions: [''], clipPublishAt: [null], staged: true, owners: [0], clipIds: [1] }
  const batch = publishReducer(beginBatch(plan), { type: 'saved', index: 0, path: 'C:\\stage\\a.mp4' })
  const restored = restorableBatch(serializeBatch(batch))
  assert.equal(restored.units[0].destination, 'instagram')
  assert.equal(restored.units[0].channelId, '900')
  assert.deepEqual(restored.targets, [{ destination: 'instagram', channelId: '900' }])
  const tampered = JSON.parse(serializeBatch(batch))
  tampered.units[0].destination = 'myspace'
  assert.equal(restorableBatch(JSON.stringify(tampered)), null, 'an unknown destination is not trusted')
})

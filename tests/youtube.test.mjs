import assert from 'node:assert/strict'
import test from 'node:test'
import {
  channelInitial, channelLabel, removeChannel, upsertChannel, youtubeMessage, YOUTUBE_CANCELED, YOUTUBE_RECONNECT,
} from '../src/youtube.ts'

const one = { id: 'UCone', title: 'Moon Tours', handle: '@moontours', avatar: null }
const two = { id: 'UCtwo', title: 'Lava Cooking', handle: null, avatar: 'data:image/png;base64,AAAA' }

test('connecting a second channel keeps the first, and reconnecting one replaces it', () => {
  const both = upsertChannel(upsertChannel([], one), two)
  assert.deepEqual(both.map(channel => channel.id), ['UCone', 'UCtwo'])
  const renamed = upsertChannel(both, { ...one, title: 'Moon Tours 2' })
  assert.deepEqual(renamed.map(channel => channel.title), ['Moon Tours 2', 'Lava Cooking'])
  assert.equal(both.length, 2, 'the original list is not changed')
})

test('disconnecting removes only that channel', () => {
  assert.deepEqual(removeChannel([one, two], 'UCone'), [two])
  assert.deepEqual(removeChannel([one, two], 'UCmissing'), [one, two])
})

test('a canceled sign-in shows nothing, and a revoked one asks to reconnect', () => {
  assert.equal(youtubeMessage(YOUTUBE_CANCELED), '')
  assert.match(youtubeMessage(YOUTUBE_RECONNECT), /Connect it again/)
})

test('readable app errors pass through and anything else gets a safe fallback', () => {
  assert.equal(youtubeMessage('Sign-in timed out. Try again.'), 'Sign-in timed out. Try again.')
  assert.match(youtubeMessage(undefined), /Couldn’t reach YouTube/)
  assert.match(youtubeMessage(new Error('x')), /Couldn’t reach YouTube/)
  assert.match(youtubeMessage('   '), /Couldn’t reach YouTube/)
  assert.equal(youtubeMessage('x'.repeat(1000)).length, 300)
})

test('channels without a picture get an initial, and labels include the handle when there is one', () => {
  assert.equal(channelInitial(one), 'M')
  assert.equal(channelInitial({ title: '  éclair ' }), 'É')
  assert.equal(channelInitial({ title: '🌙 Night' }), '🌙')
  assert.equal(channelInitial({ title: '' }), '?')
  assert.equal(channelLabel(one), 'Moon Tours · @moontours')
  assert.equal(channelLabel(two), 'Lava Cooking')
})

test('an upload that ends badly is sorted into canceled, reconnect or failed', async () => {
  const { uploadFailure } = await import('../src/youtube.ts')
  assert.deepEqual(uploadFailure('canceled'), { kind: 'canceled' })
  assert.equal(uploadFailure('reconnect').kind, 'reconnect')
  assert.match(uploadFailure('reconnect').message, /Connect it again/)
  assert.deepEqual(uploadFailure('YouTube rejected the upload (400): bad'), { kind: 'failed', message: 'YouTube rejected the upload (400): bad' })
  assert.equal(uploadFailure(undefined).kind, 'failed')
})

test('the saved channel and privacy are validated, and publishing starts private', async () => {
  const { DEFAULT_PREFERENCES, parsePreferences } = await import('../src/preferences.ts')
  assert.equal(DEFAULT_PREFERENCES.youtubePrivacy, 'private')
  assert.equal(DEFAULT_PREFERENCES.youtubeChannelId, '')
  const good = parsePreferences(JSON.stringify({ youtubeChannelId: 'UCabc_123-x', youtubePrivacy: 'unlisted' }))
  assert.equal(good.youtubeChannelId, 'UCabc_123-x')
  assert.equal(good.youtubePrivacy, 'unlisted')
  const bad = parsePreferences(JSON.stringify({ youtubeChannelId: 'a/../b', youtubePrivacy: 'everyone' }))
  assert.equal(bad.youtubeChannelId, '')
  assert.equal(bad.youtubePrivacy, 'private')
  assert.equal(parsePreferences(JSON.stringify({ youtubeChannelId: 42 })).youtubeChannelId, '')
})

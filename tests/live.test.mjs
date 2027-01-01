import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addLabel, behind, channelRows, chosen, draftDetails, draftProblem, joinLink, linkLabel, megabits, splitLink, uploadNeeded } from '../src/recording/streaming.ts'

const destination = (change = {}) => ({ id: 'a', name: 'YouTube', masked: 'a.rtmp.youtube.com · key ••••', on: false, state: 'off', seconds: 0, retryIn: 0, message: null, kilobits: 0, dropped: 0, channel: null, details: null, watch: null, ...change })
const live = (destinations, needed = 0) => ({ on: false, quality: 'full', destinations, seconds: 0, needed, sending: 0, dropped: 0, encoder: null, problem: null })

test('the upload a stream needs is said before going live', () => {
  assert.equal(uploadNeeded(live([destination()])), null)
  assert.equal(uploadNeeded(live([destination({ on: true }), destination({ on: true }), destination({ on: true })], 3 * 6160)),
    '3 destinations need about 18 Mbps of upload. Each one is sent its own copy.')
  assert.match(uploadNeeded(live([destination({ on: true })], 3160)), /^One destination needs about 3.2 Mbps/)
  assert.equal(megabits(950), '1 Mbps')
  assert.equal(chosen(live([destination({ on: true }), destination()])), 1)
})

test('every state of a destination reads as a sentence', () => {
  assert.equal(linkLabel(destination(), false), 'Off')
  assert.equal(linkLabel(destination({ on: true }), false), 'Ready')
  assert.equal(linkLabel(destination({ state: 'connecting', on: true }), true), 'Connecting…')
  assert.equal(linkLabel(destination({ state: 'live', on: true, seconds: 3725 }), true), 'Live · 01:02:05')
  assert.equal(linkLabel(destination({ state: 'retrying', on: true, retryIn: 3.2, message: 'The connection to h dropped. Reconnecting.' }), true),
    'The connection to h dropped. Reconnecting. Next try in 4 s.')
  assert.equal(linkLabel(destination({ state: 'failed', message: 'h turned the stream key down.' }), true), 'h turned the stream key down.')
  assert.equal(linkLabel(destination({ state: 'failed', on: true, message: 'h turned the stream key down.' }), true), 'h turned the stream key down. Switch it off and on to try again.')
  assert.equal(behind(destination({ state: 'live', dropped: 1 })), '1 frame skipped: the upload is not keeping up.')
  assert.equal(behind(destination({ state: 'live' })), null)
})

test('the left panel of Record reads Video, Audio and Live', () => {
  const sources = readFileSync(new URL('../src/recording/Sources.tsx', import.meta.url), 'utf8')
  assert.match(sources, /tabs=\{\['Video', 'Audio', 'Live'\]\}/)
  for (const file of ['Sources.tsx', 'Stage.tsx', 'menus.tsx', 'RecordView.tsx']) {
    const text = readFileSync(new URL(`../src/recording/${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(text, /setPanel\('(Sources|Devices)'\)|panel === '(Sources|Devices)'|in Sources\b/, file)
  }
})

test('a link with its key at the end is split, and a URL and key are joined back', () => {
  assert.deepEqual(splitLink(' rtmp://a.rtmp.youtube.com/live2/abcd-1234 '), { url: 'rtmp://a.rtmp.youtube.com/live2', key: 'abcd-1234' })
  assert.deepEqual(splitLink('rtmps://live-api-s.facebook.com:443/rtmp/FB-1?s_bl=1'), { url: 'rtmps://live-api-s.facebook.com:443/rtmp', key: 'FB-1?s_bl=1' })
  assert.equal(splitLink('rtmp://a.rtmp.youtube.com/live2'), null)
  assert.equal(splitLink('rtmp://a.rtmp.youtube.com/live2/'), null)
  assert.equal(splitLink('https://example.com/a/b'), null)
  assert.equal(joinLink('rtmp://live.twitch.tv/app/', ' live_123 '), 'rtmp://live.twitch.tv/app/live_123')
})

test('an unfinished destination survives leaving the Live tab and is forgotten on Add or Cancel', async () => {
  const { liveDraft } = await import('../src/recording/live-draft.ts')
  liveDraft.clear()
  liveDraft.set({ open: true, url: 'not-a-url', wrong: 'Enter an rtmp:// link.' })
  liveDraft.set({ key: 'secret' })
  // Leaving the tab unmounts the form; the store is untouched.
  assert.deepEqual(liveDraft.get(), { open: true, url: 'not-a-url', key: 'secret', wrong: 'Enter an rtmp:// link.' })
  let heard = 0
  const stop = liveDraft.subscribe(() => heard++)
  liveDraft.clear()
  stop()
  assert.equal(heard, 1)
  assert.deepEqual(liveDraft.get(), { open: false, url: '', key: '', wrong: null })
})

test('the draft is never written to storage', () => {
  const source = readFileSync(new URL('../src/recording/live-draft.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/)
})

test('a connected channel is offered once, and the form says what is missing', () => {
  const channels = [{ id: 'UC1', title: 'One', handle: null, avatar: null, live: true }, { id: 'UC2', title: 'Two', handle: null, avatar: null }]
  const rows = channelRows(channels, [destination({ channel: 'UC1' })], ['UC2'])
  assert.deepEqual(rows.map(row => [row.channel.id, row.added, row.chosen]), [['UC1', true, false], ['UC2', false, true]])
  const draft = { place: 'youtube', editing: null, channels: ['UC2'], title: ' Sunday ', description: ' ', privacy: 'unlisted', madeForKids: false }
  assert.equal(draftProblem(draft), null)
  assert.match(draftProblem({ ...draft, channels: [] }), /at least one channel/)
  assert.equal(draftProblem({ ...draft, channels: [], editing: 'a' }), null)
  assert.match(draftProblem({ ...draft, title: '  ' }), /title/)
  assert.match(draftProblem({ ...draft, description: 'a <b>' }), /< or >/)
  assert.deepEqual(draftDetails(draft), { title: 'Sunday', description: '', privacy: 'unlisted', madeForKids: false })
  assert.deepEqual([addLabel(1), addLabel(3)], ['Add channel', 'Add 3 channels'])
})

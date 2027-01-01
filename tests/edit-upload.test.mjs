import assert from 'node:assert/strict'
import test from 'node:test'
import { newEdit } from '../src/edit-doc.ts'
import { againUploads, changeUpload, failedState, isLate, keepUploads, lastBatch, makeUploads, nextUploads, NO_CHOICE, postedBefore, postProblems, readUploads, uploadPercent, uploadRequest } from '../src/edit-upload.ts'
import { uploadFailure } from '../src/youtube.ts'

const NOW = Date.parse('2026-12-25T12:00:00Z')
const accounts = [
  { key: 'youtube:UC1', destination: 'youtube', id: 'UC1', title: 'Channel', avatar: null },
  { key: 'facebook:f1', destination: 'facebook', id: 'f1', title: 'Page', avatar: null },
  { key: 'tiktok:t1', destination: 'tiktok', id: 't1', title: 'Account', avatar: null },
]
const doc = { ...newEdit({ id: 'e1', name: 'E', now: 1 }), post: { title: ' Christmas at home ', description: 'The tree.', tags: ['christmas'] } }
const choice = (patch = {}) => ({ ...NO_CHOICE, accounts: accounts.map(account => account.key), ...patch })
const make = (patch, made = {}) => makeUploads(doc, choice(patch), accounts, { path: 'C:/v.mp4', picture: 'p.png', batch: 'b1', now: NOW, ...made })
const stops = (patch, of = doc) => postProblems(of, choice(patch), accounts, NOW).filter(problem => problem.stops).map(problem => problem.text)

test('nothing is picked until the person picks it, and YouTube starts as private', () => {
  assert.deepEqual(NO_CHOICE, { on: false, accounts: [], who: 'private', at: '', kids: false })
  assert.deepEqual(makeUploads(doc, NO_CHOICE, accounts, { path: 'x', batch: 'b', now: NOW }), [])
})

test('each account gets what it can take', () => {
  const [youtube, facebook, tiktok] = make({ who: 'public', kids: true })
  assert.deepEqual(uploadRequest(youtube, ['old']), { command: 'youtube_upload', cancel: 'youtube_cancel_upload', args: { channelId: 'UC1', path: 'C:/v.mp4', stream: null, known: ['old'],
    metadata: { title: 'Christmas at home', description: 'The tree.\n\n#christmas', tags: [], privacy: 'public', madeForKids: true, publishAt: null } } })
  assert.equal(youtube.picture.file, 'p.png')
  assert.equal(facebook.picture, undefined)
  assert.equal(uploadRequest(facebook, []).args.caption, 'Christmas at home\n\nThe tree.\n\n#christmas')
  assert.deepEqual(uploadRequest(tiktok, []).args, { accountId: 't1', path: 'C:/v.mp4' })
})

test('a set time belongs to YouTube only, and the video stays private until then', () => {
  const at = '2026-12-26T09:00'
  const [youtube, facebook] = make({ who: 'timed', at })
  assert.equal(youtube.privacy, 'private')
  assert.equal(youtube.publishAt, new Date(at).toISOString())
  assert.equal(facebook.publishAt, null)
  assert.ok(isLate(youtube, new Date(at).getTime()) && !isLate(youtube, NOW) && !isLate(facebook, Infinity))
  assert.match(stops({ who: 'timed' }).join(), /Pick the day/)
  assert.match(stops({ who: 'timed', at: '2020-01-01T10:00' }).join(), /10 minutes/)
  assert.deepEqual(stops({ who: 'timed', at }), [])
})

test('a post without a title stops, except for TikTok, which takes no text', () => {
  const bare = { ...doc, post: undefined }
  assert.match(stops({}, bare).join(), /no title/)
  assert.deepEqual(stops({ accounts: ['tiktok:t1'] }, bare), [])
})

test('one upload at a time for each account, and accounts do not wait for each other', () => {
  const second = make({}, { batch: 'b2' })
  let list = [...make({}), ...second]
  assert.deepEqual(nextUploads(list).map(upload => upload.id), ['b1-0', 'b1-1', 'b1-2'])
  list = changeUpload(list, 'b1-0', { state: { is: 'sending', fraction: 0.5 } })
  assert.deepEqual(nextUploads(list).map(upload => upload.id), ['b1-1', 'b1-2'])
  list = changeUpload(list, 'b1-0', { state: { is: 'posted', videoId: 'v', url: '' } })
  assert.deepEqual(nextUploads(list).map(upload => upload.id), ['b2-0', 'b1-1', 'b1-2'].sort((a, b) => list.findIndex(u => u.id === a) - list.findIndex(u => u.id === b)))
  assert.deepEqual(lastBatch(list, 'e1').map(upload => upload.batch), ['b2', 'b2', 'b2'])
  assert.equal(postedBefore(list, 'e1', accounts[0]).id, 'b1-0')
  assert.equal(postedBefore(list, 'e1', accounts[1]), undefined)
})

test('trying again never sends what was posted, and never one whose time went by', () => {
  let list = changeUpload(make({}), 'b1-0', { state: { is: 'posted', videoId: 'v', url: '' } })
  list = changeUpload(list, 'b1-1', { state: failedState(uploadFailure('reconnect', 'facebook')) })
  list = changeUpload(list, 'b1-2', { state: { is: 'failed', why: 'x', late: true } })
  assert.equal(list[1].state.reconnect, true)
  assert.deepEqual(againUploads(list, list.map(upload => upload.id)).map(upload => upload.state.is), ['posted', 'waiting', 'failed'])
  assert.equal(failedState(uploadFailure('offline')).later, 'connection')
  assert.equal(failedState(uploadFailure('quota')).later, 'limit')
  assert.deepEqual(failedState(uploadFailure('canceled')), { is: 'canceled' })
})

test('the list survives a restart: what was being sent goes on, and damage never posts anything', () => {
  let list = changeUpload(make({ who: 'timed', at: '2026-12-26T09:00' }), 'b1-0', { state: { is: 'sending', fraction: 0.4 } })
  list = changeUpload(list, 'b1-1', { state: { is: 'posted', videoId: 'v', url: 'https://x.y' } })
  const back = readUploads(keepUploads(list))
  assert.deepEqual(back, changeUpload(list, 'b1-0', { state: { is: 'waiting' } }))
  const damaged = patch => readUploads(JSON.stringify([{ ...list[0], ...patch }]))
  assert.deepEqual(damaged({ publishAt: 'soon' }), [])
  assert.deepEqual(damaged({ publishAt: undefined }), [])
  assert.deepEqual(damaged({ privacy: 'everyone' }), [])
  assert.deepEqual(damaged({ state: { is: 'what' } }), [])
  assert.deepEqual(readUploads('{'), []); assert.deepEqual(readUploads(null), [])
})

test('a long list forgets only what is over', () => {
  const many = Array.from({ length: 320 }, (_, at) => ({ ...make({})[0], id: `x${at}`, state: at < 5 ? { is: 'waiting' } : { is: 'canceled' } }))
  const kept = JSON.parse(keepUploads(many))
  assert.equal(kept.length, 300)
  assert.deepEqual(kept.slice(0, 6).map(upload => upload.id), ['x0', 'x1', 'x2', 'x3', 'x4', 'x25'])
})

test('progress covers the posts that are under way', () => {
  assert.equal(uploadPercent([]), null)
  let list = make({ accounts: ['youtube:UC1', 'facebook:f1'] })
  list = changeUpload(list, 'b1-0', { state: { is: 'sending', fraction: 0.5 } })
  assert.equal(uploadPercent(list), 25)
  assert.equal(uploadPercent(list.map(upload => ({ ...upload, state: { is: 'posted', videoId: 'v', url: '' } }))), null)
})

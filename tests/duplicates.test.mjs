import assert from 'node:assert/strict'
import test from 'node:test'
import { addUpload, findDuplicates, footageOf, normalizeTitle, readHistory } from '../src/duplicates.ts'
import { beginBatch, restorableBatch, serializeBatch } from '../src/publish.ts'

const NOW = Date.parse('2026-12-22T12:00:00Z')
const source = { name: 'Episode 4.mp4', bytes: 5000, duration: 3600 }
const clip = (over = {}) => ({ id: 1, title: 'Why the moon drifts away', seconds: 30, footage: footageOf(source, [{ start: 100, end: 130 }]), ...over })
const record = (over = {}) => ({
  destination: 'youtube', channelId: 'UCone', videoId: 'aaaaaaaaaaa', url: 'https://youtu.be/aaaaaaaaaaa',
  title: 'Old title', at: '2026-12-01T10:00:00Z', footage: footageOf(source, [{ start: 100, end: 130 }]), ...over,
})
const targets = [{ destination: 'youtube', channelId: 'UCone' }]
const channel = (videos, complete = true) => new Map([['UCone', { videos, complete }]])
const find = (over = {}) => findDuplicates({ clips: [clip()], targets, history: [], uploads: new Map(), now: NOW, ...over }).get(1) ?? []

test('the same footage uploaded before is a repeat, whatever it was called', () => {
  const [match, ...more] = find({ history: [record()] })
  assert.equal(more.length, 0)
  assert.equal(match.strength, 'same')
  assert.equal(match.title, 'Old title')
  assert.equal(match.url, 'https://youtu.be/aaaaaaaaaaa')
})

test('a renamed or re-downloaded source is still recognised, another video is not', () => {
  const renamed = footageOf({ name: 'final cut.mp4', bytes: 5000, duration: 3600 }, [{ start: 100, end: 130 }])
  const downloadedAgain = footageOf({ name: 'episode 4.mp4', bytes: 4111, duration: 3600.4 }, [{ start: 101, end: 130 }])
  const other = footageOf({ name: 'Episode 5.mp4', bytes: 6000, duration: 3600 }, [{ start: 100, end: 130 }])
  for (const footage of [renamed, downloadedAgain]) assert.equal(find({ history: [record({ footage })] })[0]?.strength, 'same')
  assert.deepEqual(find({ history: [record({ footage: other })] }), [])
})

test('footage that only partly overlaps is worth a look, and footage that does not is left alone', () => {
  const part = footageOf(source, [{ start: 115, end: 175 }])
  const apart = footageOf(source, [{ start: 500, end: 530 }])
  assert.equal(find({ history: [record({ footage: part })] })[0]?.strength, 'maybe')
  assert.deepEqual(find({ history: [record({ footage: apart })] }), [])
})

test('only the chosen accounts are compared', () => {
  assert.deepEqual(find({ history: [record({ channelId: 'UCtwo' })] }), [])
  assert.deepEqual(find({ history: [record({ destination: 'tiktok' })] }), [])
  const tiktok = find({ targets: [{ destination: 'tiktok', channelId: 'me' }], history: [record({ destination: 'tiktok', channelId: 'me', url: '' })] })
  assert.equal(tiktok[0]?.strength, 'same')
})

test('a video on the channel with the same title and length is a repeat, even if uploaded elsewhere', () => {
  const same = find({ uploads: channel([{ id: 'bbbbbbbbbbb', title: 'Why the MOON drifts away! 🌙 #shorts', seconds: 31 }]) })
  assert.equal(same[0]?.strength, 'same')
  assert.equal(same[0]?.url, 'https://youtu.be/bbbbbbbbbbb')
  const longer = find({ uploads: channel([{ id: 'bbbbbbbbbbb', title: 'Why the moon drifts away', seconds: 90 }]) })
  assert.equal(longer[0]?.strength, 'maybe')
  const unknown = find({ clips: [clip({ seconds: null })], uploads: channel([{ id: 'bbbbbbbbbbb', title: 'Why the moon drifts away', seconds: 30 }]) })
  assert.equal(unknown[0]?.strength, 'maybe')
})

test('a reworded title of the same length is only a maybe, and length alone says nothing', () => {
  const reworded = find({ uploads: channel([{ id: 'bbbbbbbbbbb', title: 'Why the moon slowly drifts away', seconds: 30 }]) })
  assert.equal(reworded[0]?.strength, 'maybe')
  assert.deepEqual(find({ uploads: channel([{ id: 'bbbbbbbbbbb', title: 'How to bake bread at home', seconds: 30 }]) }), [])
})

test('a matching title is not certain when this PC knows that video is other footage', () => {
  const found = find({
    history: [record({ footage: footageOf(source, [{ start: 900, end: 930 }]) })],
    uploads: channel([{ id: 'aaaaaaaaaaa', title: 'Why the moon drifts away', seconds: 30 }]),
  })
  assert.equal(found.length, 1)
  assert.equal(found[0].strength, 'maybe')
})

test('a video deleted from the channel can be uploaded again', () => {
  assert.deepEqual(find({ history: [record()], uploads: channel([]) }), [])
  // A list that was cut short, or an upload made moments ago, proves nothing.
  assert.equal(find({ history: [record()], uploads: channel([], false) })[0]?.strength, 'same')
  assert.equal(find({ history: [record({ at: '2026-12-22T11:59:00Z' })], uploads: channel([]) })[0]?.strength, 'same')
})

test('titles are compared without case, punctuation or hashtags, in any language', () => {
  assert.equal(normalizeTitle('  Moon’s Edge — Part 2!! #Shorts '), 'moon s edge part 2')
  assert.equal(normalizeTitle('#moon'), 'moon')
  assert.equal(normalizeTitle('Ìdúpẹ́ ọpẹ́'), normalizeTitle('ÌDÚPẸ́, ỌPẸ́'))
})

test('the history keeps one entry per video, forgets the oldest and ignores damage', () => {
  const twice = addUpload(addUpload([], record()), record({ title: 'New' }))
  assert.deepEqual(twice.map(item => item.title), ['New'])
  assert.deepEqual(addUpload(twice, record({ videoId: 'ccccccccccc' }), 1).map(item => item.videoId), ['ccccccccccc'])
  assert.deepEqual(readHistory(JSON.stringify([record(), null, { destination: 'myspace' }])), [record()])
  assert.deepEqual(readHistory('not json'), [])
  assert.equal(readHistory(JSON.stringify([record({ footage: { name: 'x' } })]))[0].footage, undefined)
})

test('each upload carries its footage, also after the app was closed', () => {
  const footage = footageOf(source, [{ start: 100, end: 130 }])
  const batch = beginBatch({
    targets, privacy: 'private', madeForKids: false, clipTitles: ['Moon'], clipDescriptions: [''], clipPublishAt: [null],
    clipFootage: [footage], staged: false, owners: [0], clipIds: [1],
  })
  assert.deepEqual(batch.units[0].footage, footage)
  const saved = { ...batch, units: [{ ...batch.units[0], path: 'moon.mp4' }] }
  assert.deepEqual(restorableBatch(serializeBatch(saved)).units[0].footage, footage)
})

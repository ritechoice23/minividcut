import assert from 'node:assert/strict'
import test from 'node:test'
import { KIND_LABEL, kindsPresent, ofKind, plural, workItems, WORK_KINDS } from '../src/home.ts'

const project = (id, name, updatedAt, clips = 3) => ({
  id, name, sourceName: `${name}.mp4`, sourcePath: `C:/v/${name}.mp4`, duration: 600, clips, createdAt: 0, updatedAt,
})
const folder = (id, name, updatedAt, videos = 12) => ({ id, name, root: `C:/footage/${name}`, videos, duration: 3900, updatedAt })
const edit = (id, name, updatedAt, tracks = 2) => ({ id, name, media: 4, tracks, duration: 95, updatedAt })

test('the home list mixes all three kinds, newest first', () => {
  const items = workItems(
    [project('p1', 'Keynote', 300), project('p2', 'Podcast', 100)],
    [folder('f1', 'Shoot day', 200)],
    [edit('e1', 'Promo', 400)],
  )
  assert.deepEqual(items.map(item => item.id), ['e1', 'p1', 'f1', 'p2'])
  assert.deepEqual(items.map(item => item.kind), ['edit', 'short', 'folder', 'short'])
})

test('each item says where it came from and how much is in it', () => {
  const [short, aFolder, anEdit] = workItems([project('p1', 'Keynote', 3)], [folder('f1', 'Shoot', 2)], [edit('e1', 'Promo', 1)])
  assert.equal(short.kind, 'short')
  assert.equal(short.source, 'Keynote.mp4')
  assert.equal(short.count, '3 clips')
  assert.equal(short.duration, 600)

  assert.equal(aFolder.kind, 'folder')
  assert.equal(aFolder.source, 'C:/footage/Shoot')
  assert.match(aFolder.count, /^12 videos · /)
  // A folder has no single length to show over its thumbnail.
  assert.equal(aFolder.duration, 0)

  assert.equal(anEdit.kind, 'edit')
  assert.equal(anEdit.source, '4 files')
  assert.equal(anEdit.count, '2 tracks')
})

test('one of each is counted as one', () => {
  const [short, , anEdit] = workItems([project('p1', 'A', 3, 1)], [folder('f1', 'B', 2, 1)], [edit('e1', 'C', 1, 1)])
  assert.equal(short.count, '1 clip')
  assert.equal(anEdit.count, '1 track')
  assert.equal(anEdit.source, '4 files')
  assert.equal(plural(0, 'clip'), '0 clips')
})

test('a tie keeps shorts, then folders, then edits', () => {
  const items = workItems([project('p1', 'A', 5)], [folder('f1', 'B', 5)], [edit('e1', 'C', 5)])
  assert.deepEqual(items.map(item => item.kind), ['short', 'folder', 'edit'])
})

test('the filter only offers kinds there is something to show', () => {
  assert.deepEqual(kindsPresent(workItems([], [], [])), [])
  assert.deepEqual(kindsPresent(workItems([project('p1', 'A', 1)], [], [])), ['short'])
  assert.deepEqual(kindsPresent(workItems([project('p1', 'A', 1)], [], [edit('e1', 'C', 2)])), ['short', 'edit'])
  assert.deepEqual(kindsPresent(workItems([project('p1', 'A', 1)], [folder('f1', 'B', 3)], [edit('e1', 'C', 2)])), WORK_KINDS)
})

test('filtering keeps only the kind asked for, and “all” keeps everything', () => {
  const items = workItems([project('p1', 'A', 1)], [folder('f1', 'B', 3)], [edit('e1', 'C', 2)])
  assert.deepEqual(ofKind(items, 'all').map(item => item.id), ['f1', 'e1', 'p1'])
  assert.deepEqual(ofKind(items, 'short').map(item => item.id), ['p1'])
  assert.deepEqual(ofKind(items, 'folder').map(item => item.id), ['f1'])
  assert.deepEqual(ofKind(items, 'edit').map(item => item.id), ['e1'])
  // Filtering never hands back the list it was given.
  assert.notEqual(ofKind(items, 'all'), items)
})

test('every kind has a tag to show', () => {
  for (const kind of WORK_KINDS) assert.ok(KIND_LABEL[kind], `${kind} has no label`)
})

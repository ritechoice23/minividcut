import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cleanProjectName, nameFromVideo, parseProjects, relativeTime, removeProject, uniqueName, upsertProject,
} from '../src/projects.ts'

const meta = (id, name, updatedAt) => ({ id, name, sourceName: 'a.mp4', sourcePath: 'C:/a.mp4', duration: 60, clips: 2, createdAt: 1, updatedAt })

test('names come from the video file without its extension', () => {
  assert.equal(nameFromVideo('Moon Tour.final.mp4'), 'Moon Tour.final')
  assert.equal(nameFromVideo('.mp4'), 'Untitled project')
  assert.equal(nameFromVideo('   '), 'Untitled project')
})

test('names are collapsed, trimmed and limited', () => {
  assert.equal(cleanProjectName('  my   long\n name '), 'my long name')
  assert.equal(cleanProjectName('x'.repeat(200)).length, 80)
})

test('duplicate names get a number, ignoring case and the project being renamed', () => {
  assert.equal(uniqueName('Trip', ['Other']), 'Trip')
  assert.equal(uniqueName('Trip', ['trip']), 'Trip 2')
  assert.equal(uniqueName('Trip', ['Trip', 'Trip 2']), 'Trip 3')
  assert.equal(uniqueName('Trip', ['Trip'], 'Trip'), 'Trip')
  assert.ok(uniqueName('x'.repeat(80), ['x'.repeat(80)]).length <= 80)
})

test('the saved list drops invalid and repeated entries and sorts newest first', () => {
  const raw = JSON.stringify([
    meta('a', 'Old', 10), meta('b', 'New', 30), meta('b', 'Repeat', 99),
    { id: '../x', name: 'Bad id' }, { id: 'c', name: '  ' }, null, 'text', meta('d', 'Mid', 20),
  ])
  assert.deepEqual(parseProjects(raw).map(item => item.id), ['b', 'd', 'a'])
  assert.deepEqual(parseProjects('not json'), [])
  assert.deepEqual(parseProjects('{}'), [])
  assert.deepEqual(parseProjects(null), [])
})

test('upserting replaces a project and removing deletes it', () => {
  const list = [meta('a', 'A', 10), meta('b', 'B', 20)]
  const next = upsertProject(list, meta('a', 'A renamed', 30))
  assert.deepEqual(next.map(item => item.name), ['A renamed', 'B'])
  assert.deepEqual(removeProject(next, 'b').map(item => item.id), ['a'])
})

test('relative times read naturally', () => {
  const now = Date.UTC(2026, 11, 13, 12)
  assert.equal(relativeTime(now - 10_000, now), 'just now')
  assert.equal(relativeTime(now - 5 * 60_000, now), '5 min ago')
  assert.equal(relativeTime(now - 3 * 3_600_000, now), '3 h ago')
  assert.equal(relativeTime(now - 30 * 3_600_000, now), 'yesterday')
  assert.equal(relativeTime(now - 4 * 86_400_000, now), '4 days ago')
})

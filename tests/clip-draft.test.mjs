import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDraft } from '../src/clip-draft.ts'

const source = { path: 'C:/v/talk.mp4', name: 'talk.mp4', duration: 100, width: 1920, height: 1080, bytes: 1 }
const base = {
  version: 2, projectId: 'p1', source, range: { start: 0, end: 100 }, sections: [],
  format: 'portrait', quality: 'high', framing: 'fill', positions: { landscape: { x: .5, y: .5 }, portrait: { x: .5, y: .5 } },
  captions: {}, captionStyle: null,
}
const read = value => parseDraft(JSON.stringify(value))

test('a draft that is not saved JSON, has no source path or has an unknown version is refused', () => {
  assert.equal(parseDraft(null), null)
  assert.equal(parseDraft('not json'), null)
  assert.equal(read({ ...base, version: 3 }), null)
  assert.equal(read({ ...base, source: { ...source, path: 5 } }), null)
})

test('a version 1 draft is read as version 2', () => {
  assert.equal(read({ ...base, version: 1, clips: [] })?.version, 2)
})

test('clips are kept in order with ids, titles and a normalised review status', () => {
  const draft = read({ ...base, clips: [
    { id: 4, start: 10, end: 20, title: 'First', reviewStatus: 'bogus' },
    { id: 9, start: 30, end: 45, title: 'Second' },
  ] })
  assert.deepEqual(draft.clips.map(clip => [clip.id, clip.start, clip.end, clip.title]), [[4, 10, 20, 'First'], [9, 30, 45, 'Second']])
  for (const clip of draft.clips) assert.ok(clip.reviewStatus === undefined || typeof clip.reviewStatus === 'string')
  assert.notEqual(draft.clips[0].reviewStatus, 'bogus')
})

test('a clip that falls outside the video is dropped, the rest survive', () => {
  const draft = read({ ...base, clips: [{ id: 1, start: 90, end: 500 }, { id: 2, start: 10, end: 20 }, { id: 'x', start: 1, end: 5 }] })
  assert.deepEqual(draft.clips.map(clip => clip.id), [2])
})

test('legacy single text and text list become design layers on the clip', () => {
  const draft = read({ ...base, clips: [{ id: 1, start: 0, end: 10, text: { id: 't', text: 'Hello', x: .5, y: .5, size: .05, color: '#fff', font: 'Arial' } }] })
  const [clip] = draft.clips
  assert.ok(Array.isArray(clip.design) && clip.design.length === 1)
  assert.equal(clip.text, undefined)
  assert.equal(clip.texts, undefined)
})

test('kept ranges that are missing or invalid fall back to the whole video', () => {
  assert.deepEqual(read({ ...base, clips: [] }).keptRanges, [{ start: 0, end: 100 }])
  assert.deepEqual(read({ ...base, clips: [], keptRanges: [{ start: 5, end: 500 }] }).keptRanges, [{ start: 0, end: 100 }])
  assert.deepEqual(read({ ...base, clips: [], keptRanges: [{ start: 0, end: 10 }, { start: 20, end: 40 }] }).keptRanges, [{ start: 0, end: 10 }, { start: 20, end: 40 }])
})

test('fields this build does not know about survive a read', () => {
  const draft = read({ ...base, clips: [], future: { a: 1 }, music: { track: { id: 'x' }, volume: .5 }, playhead: 33 })
  assert.deepEqual(draft.future, { a: 1 })
  assert.equal(draft.playhead, 33)
  assert.equal(draft.music.volume, .5)
})

test('a draft with no clips array reads as no clips', () => {
  assert.deepEqual(read({ ...base }).clips, [])
})

test('markers are read, cleaned and kept in order; a project saved before markers has none', () => {
  assert.equal('marks' in read({ ...base, clips: [] }), false)
  const draft = read({ ...base, clips: [], marks: [{ id: 'b', at: 40, label: 'two' }, { id: 'a', at: 12 }, { id: 'bad', at: 500 }, { at: 3 }] })
  assert.deepEqual(draft.marks, [{ id: 'a', at: 12, label: '' }, { id: 'b', at: 40, label: 'two' }])
  assert.deepEqual(read({ ...base, clips: [], marks: 'nope' }).marks, [])
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { runAction } from '../src/edit-actions.ts'
import { addMedia, newEdit, parseEdit, placeMedia, serializeEdit } from '../src/edit-doc.ts'
import { checkPost, descriptionText, postText, readTags, spokenText, suggestThumb } from '../src/edit-post.ts'
import { fitTitle, SMALLEST } from '../src/edit-thumbnail-text.ts'
import { commitStep, emptyHistory } from '../src/edit-history.ts'

function clip(extra = {}) {
  const made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/a.mp4', name: 'a.mp4', duration: 60, width: 1920, height: 1080, ...extra })
  return placeMedia(made.doc, made.id, { track: 't1', start: 0 }).doc
}
const run = (doc, id, args, time = 4) => runAction(id, { doc, time, selection: [] }, args).doc
const found = post => checkPost({ ...clip(), post: { title: 'Baking bread with my son', description: 'We bake a loaf.', tags: ['bread'], ...post } }).map(problem => problem.text).join(' ')

test('the post text is kept with the edit, one part at a time, and can be undone', () => {
  const doc = run(clip(), 'write-post', { title: ' Carols at home ', tags: '#Christmas family, #christmas' })
  assert.deepEqual(doc.post, { title: 'Carols at home', description: '', tags: ['Christmas', 'family'] })
  assert.deepEqual(run(doc, 'write-post', { description: 'We sing three songs.' }).post, { title: 'Carols at home', description: 'We sing three songs.', tags: ['Christmas', 'family'] })
  assert.deepEqual(parseEdit(serializeEdit(doc)), doc)
  assert.equal(commitStep(emptyHistory(), clip(), doc).history.past.length, 1)
  assert.throws(() => run(doc, 'write-post', {}), /title/)
  assert.deepEqual(readTags('#été #日本 a-b #'), ['été', '日本', 'ab'])
})

test('credits for sounds are added to the description once', () => {
  const doc = run(clip({ credit: 'Song by A. Person (CC BY)' }), 'write-post', { description: 'Hello.', tags: 'one two' })
  assert.equal(postText(doc), 'Hello.\n\nCredits\nSong by A. Person (CC BY)\n\n#one #two')
  assert.equal(postText(run(doc, 'write-post', { description: 'Song by A. Person (CC BY)' })).match(/A\. Person/g).length, 1)
})

test('the check finds what should not be posted, and nothing in a plain post', () => {
  assert.equal(found({}), '')
  assert.match(found({ title: '' }), /no title/)
  assert.match(found({ title: 'a'.repeat(101) }), /101 characters/)
  assert.match(found({ title: 'a'.repeat(80) }), /cut off/)
  assert.match(found({ description: 'é'.repeat(2600) }), /longer than the limit/)
  assert.match(found({ description: 'By [Your Name]' }), /\[Your Name\]/)
  assert.match(found({ description: 'Save XX% today' }), /XX%/)
  assert.match(found({ description: 'In this video, a true game changer' }), /in this video.*game changer/)
  assert.match(found({ tags: 'abcdefghijklmnop'.split('') }), /16 hashtags/)
  assert.match(found({ tags: 'abcdef'.split('') }), /spam/)
  assert.match(found({ title: 'BAKING BREAD NOW' }), /capitals/)
  assert.match(found({ description: 'a <b>' }), /< and >/)
  assert.equal(found({ description: 'Nice #bread' }), '')
  assert.match(found({ description: 'abcdefghijklmnop'.split('').map(tag => `#${tag}`).join(' '), tags: [] }), /16 hashtags/)
})

test('hashtags sit in the description, each once', () => {
  const post = { title: 'Bread', description: 'We bake. #Bread', tags: ['bread', 'family'] }
  assert.equal(descriptionText(post), 'We bake. #Bread\n\n#family')
  assert.equal(postText({ ...clip(), post }), 'We bake. #Bread\n\n#family')
  // What is being typed is left alone, down to the last space.
  assert.equal(descriptionText({ ...post, description: 'We bake #family #bread ' }), 'We bake #family #bread ')
  assert.equal(descriptionText({ ...post, description: 'https://a.b/#bread', tags: ['bread'] }), 'https://a.b/#bread\n\n#bread')
})

test('a thumbnail is suggested from a moment that has a picture', () => {
  assert.equal(suggestThumb(clip(), 4).at, 4)
  assert.equal(suggestThumb(clip(), 0).at, 20)
  assert.equal(suggestThumb(clip(), 500).at, 20)
  assert.equal(suggestThumb(newEdit({ id: 'e', name: 'E', now: 1 }), 0), undefined)
})

test('a post is written from what is said, or else from the titles', () => {
  assert.equal(spokenText(clip({ transcript: [{ start: 1, end: 3, text: 'Hello there' }, { start: 5, end: 6, text: 'friends' }] })), 'Hello there friends')
  assert.equal(spokenText(run(clip(), 'add-text', { text: 'Fresh bread' })), 'Fresh bread')
  assert.equal(spokenText(clip()), '')
})

test('an edit keeps up to three thumbnails, each changed or removed alone', () => {
  let doc = run(clip(), 'make-thumbnail', { title: 'Fresh bread' })
  assert.deepEqual(doc.thumbs, [{ id: 'p1', at: 4, title: 'Fresh bread', place: 'left', color: '#ffffff', accent: '#cefa72', back: 'frame', person: false }])
  doc = run(run(doc, 'make-thumbnail', { at: 9, person: true }), 'make-thumbnail', { back: '#f00' })
  assert.throws(() => run(doc, 'make-thumbnail', {}), /up to 3/)
  doc = run(doc, 'make-thumbnail', { id: 'p2', place: 'bottom' })
  assert.equal(doc.thumbs[1].place, 'bottom'); assert.equal(doc.thumbs[1].person, true); assert.equal(doc.thumbs[1].at, 9)
  assert.equal(doc.thumbs[2].back, '#ff0000')
  assert.deepEqual(parseEdit(serializeEdit(doc)), doc)
  assert.deepEqual(run(doc, 'make-thumbnail', { id: 'p2', remove: true }).thumbs.map(thumb => thumb.id), ['p1', 'p3'])
  assert.throws(() => run(doc, 'make-thumbnail', { id: 'p9' }), /no thumbnail p9/)
  assert.throws(() => run(clip(), 'make-thumbnail', { at: 500 }), /no picture/)
})

test('thumbnail words are as large as fits and never too small for a phone', () => {
  const measure = (text, size) => text.length * size * 0.65
  const short = fitTitle('Fresh bread', 640, 560, measure)
  assert.ok(short.size >= 110)
  const long = fitTitle('How we bake our bread', 640, 560, measure)
  assert.equal(long.lines.join(' '), 'How we bake our bread')
  assert.ok(long.size >= SMALLEST && long.lines.every(line => measure(line, long.size) <= 640))
  assert.throws(() => fitTitle('Internationalization considerations', 640, 560, measure), /too long/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, parseEdit } from '../src/edit-doc.ts'
import { readStyle, recipes, styleDraft, styleGroups, withEnding, writeStyle } from '../src/edit-styles.ts'
import { styleFromEdit, withFiles } from '../src/styles/from-edit.ts'
import { runAction } from '../src/edit-actions.ts'

const words = text => [{ start: 0, end: 4, text, words: text.split(' ').map((word, at) => ({ text: word, start: at, end: at + 1 })) }]
function edit() {
  let doc = { ...newEdit({ id: 'e', name: 'Talk', now: 1 }), format: 'portrait' }
  const talk = addMedia(doc, { kind: 'video', path: 'C:/v/talk.mp4', name: 'talk.mp4', duration: 60, width: 1080, height: 1920, transcript: words('we give thanks today') })
  const song = addMedia(talk.doc, { kind: 'audio', path: 'C:/v/song.mp3', name: 'song.mp3', duration: 90, width: 0, height: 0, transcript: [] })
  doc = song.doc
  const track = doc.tracks[0].id
  return { ...doc, items: [0, 1, 2].map(at => ({ id: `i${at + 1}`, kind: 'clip', media: talk.id, track, start: at * 4, length: 4, sourceStart: at * 5, effects: [] }))
    .concat({ id: 'i4', kind: 'audio', media: song.id, track, start: 0, length: 12, sourceStart: 0 }) }
}
const style = { ...recipes[1], name: 'Mine', id: 'x', folder: 'C:\\styles\\x', transition: 'none', effect: undefined,
  grade: { contrast: 12 }, roomGrade: { exposure: -0.5 }, behind: { with: 'own', edge: 20, soft: 30, repair: 80 }, grain: 20, voice: true, master: { loudness: -16, even: 50, small: 30 },
  zoom: { to: 110, x: 50, y: 40, push: 3 }, music: { gain: -8, dip: -3, ending: true },
  match: { black: 0.03, white: 0.97, skin: [[0.3, 0.2, 0.15], [0.6, 0.4, 0.33], [0.7, 0.5, 0.44]] },
  fixed: [
    { id: 'item-1', kind: 'text', text: 'Hello', title: 'Bold', when: 'all', place: { hold: 'top-left', x: 2, y: 3, size: 4 }, set: { boxPadX: 40 } },
    { id: 'item-2', kind: 'picture', file: 'wall.png', width: 1080, height: 1920, when: 'all', cover: true, behind: true, blend: 'multiply', place: { hold: 'center', x: 0, y: 0, size: 100 } },
    { id: 'item-3', kind: 'shade', color: '#101020', opacity: 80, from: 'bottom', size: 40, when: 'all', place: { hold: 'center', x: 0, y: 0, size: 100 } },
    { id: 'item-4', kind: 'video', file: 'close.mp4', width: 1080, height: 1920, seconds: 5, when: 'after', place: { hold: 'center', x: 0, y: 0, size: 100 } },
  ] }

test('a style with colors, layers, movement and a closing is saved and read without loss', () => {
  const { recipe, left } = readStyle(JSON.parse(writeStyle(style)))
  assert.deepEqual(left, [])
  for (const key of ['grade', 'roomGrade', 'behind', 'grain', 'voice', 'master', 'zoom', 'music', 'match', 'fixed']) assert.deepEqual(recipe[key], style[key], key)
  const broken = readStyle({ ...JSON.parse(writeStyle(style)), zoom: { to: 900 }, grade: { contrast: 999 }, match: 4 })
  assert.deepEqual(broken.left.sort(), ['approved look', 'colors', 'zoom'])
})
test('it dresses an edit, and doing so twice changes nothing more', () => {
  const doc = edit(), picks = styleGroups(doc, style).filter(group => group !== 'Pacing' && group !== 'Titles')
  const once = styleDraft(doc, style, picks), clip = id => once.items.find(item => item.id === id)
  assert.deepEqual(clip('i1').props.grade, style.grade)
  assert.equal(clip('i1').props.scale, undefined)
  assert.equal(clip('i2').props.scale, 110)
  assert.equal(clip('i2').props.y, 1)
  assert.equal(clip('i3').props.scale, undefined)
  assert.deepEqual([...clip('i1').effects].sort(), ['grain', 'slow-zoom'])
  assert.equal(clip('i1').props.fx['slow-zoom'], 20)
  assert.equal(clip('i1').props.studio, true)
  assert.deepEqual([clip('i4').length, clip('i4').sourceStart, clip('i4').props.gain], [12, 78, -8])
  const part = name => once.items.find(item => item.by?.part === `fixed:${name}`)
  assert.deepEqual([part('item-2').props.tuck, part('item-2').props.blend, part('item-2').length], [true, 'multiply', 12])
  assert.deepEqual([part('item-3').fill.fromOpacity, part('item-3').fill.toOpacity, part('item-3').props.y], [0, 80, 30])
  assert.deepEqual([part('item-4').kind, part('item-4').start, part('item-4').length], ['clip', 12, 5])
  const strip = value => JSON.parse(JSON.stringify(value.items))
  assert.deepEqual(strip(styleDraft(once, style, picks)), strip(once))
  assert.deepEqual(once.master, { ...style.master, by: 'Mine' })
  const read = parseEdit(JSON.stringify(once))
  assert.deepEqual(read.master, once.master)
  assert.deepEqual(JSON.parse(JSON.stringify(read.items)), strip(once))
  const plain = styleDraft(once, recipes[0], ['Color'])
  assert.deepEqual(plain.items[0].effects, [recipes[0].effect])
  assert.equal(plain.items[0].props.behind, undefined)
})
test('an edit becomes a style that gives the next edit the same look', () => {
  const doc = edit(), picks = styleGroups(doc, style).filter(group => group !== 'Pacing' && group !== 'Titles'), dressed = styleDraft(doc, style, picks)
  const { recipe, files } = styleFromEdit(dressed, 'From edit')
  assert.deepEqual(files.map(entry => entry.file), ['wall.png', 'close.mp4'])
  const again = withFiles({ ...recipe, folder: style.folder }, new Map([['wall.png', 'wall 2.png']]))
  assert.equal(again.fixed.find(entry => entry.kind === 'picture').file, 'wall 2.png')
  for (const key of ['grade', 'roomGrade', 'behind', 'grain', 'voice', 'master', 'zoom']) assert.deepEqual(recipe[key], style[key], key)
  assert.deepEqual(readStyle(JSON.parse(writeStyle(recipe))).left, [])
  const next = styleDraft(doc, again, picks)
  for (const id of ['i1', 'i2']) assert.deepEqual(JSON.parse(JSON.stringify(next.items.find(item => item.id === id).props)), JSON.parse(JSON.stringify(dressed.items.find(item => item.id === id).props)))
  assert.throws(() => styleFromEdit({ ...doc, items: [] }, 'Nothing'), /footage/)
})
test('something placed by hand keeps its place when its edit becomes a style', () => {
  const doc = edit()
  const put = { ...doc, items: [...doc.items, { id: 'i9', kind: 'text', text: 'Name', track: doc.tracks.at(-1).id, start: 0, length: 12, props: { title: 'Bold', size: 20, align: 'Left', x: 3, y: -38 } }] }
  const { recipe } = styleFromEdit(put, 'Hand'), shown = styleDraft(doc, recipe, ['Fixed items']).items.find(item => item.kind === 'text')
  assert.ok(Math.abs(shown.props.x - 3) < 0.2 && Math.abs(shown.props.y + 38) < 0.2 && Math.abs(shown.props.size - 20) < 0.3, JSON.stringify(shown.props))
})
test('music ends where it is told to, and a short song is left alone', () => {
  const doc = edit(), at = withEnding(doc, 10).items.find(item => item.kind === 'audio')
  assert.deepEqual([at.length, at.sourceStart], [10, 80])
  const short = { ...doc, media: doc.media.map(media => media.kind === 'audio' ? { ...media, duration: 5 } : media) }
  assert.deepEqual(withEnding(short).items, short.items)
})
test('grading and standing behind are ordinary actions', () => {
  const ctx = { doc: edit(), time: 0, selection: ['i1'] }, run = (doc, id, args) => runAction(id, { ...ctx, doc }, args).doc
  assert.throws(() => run(ctx.doc, 'set-grade', { settings: 'exposure 1', part: 'background' }), /own/)
  const cut = run(ctx.doc, 'remove-background', { with: 'own', repair: 60 })
  const graded = run(cut, 'set-grade', { settings: 'exposure -0.4', part: 'background' })
  assert.deepEqual([graded.items[0].props.behind.repair, graded.items[0].props.roomGrade], [60, { exposure: -0.4 }])
  const shape = run(graded, 'add-shape', { shape: 'rectangle', at: 0 }), id = shape.items.at(-1).id
  assert.equal(run(shape, 'stand-behind', { item: id }).items.at(-1).props.tuck, true)
  assert.throws(() => run(ctx.doc, 'stand-behind', { item: 'i2' }), /cut out/)
})

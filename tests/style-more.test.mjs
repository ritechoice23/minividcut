import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, parseEditReport, serializeEdit, spokenStretches, trackCaptions } from '../src/edit-doc.ts'
import { readStyle, recipes, styleDraft, styleGroups, withEnding, writeStyle } from '../src/edit-styles.ts'
import { styleFromEdit } from '../src/styles/from-edit.ts'
import { isOpening } from '../src/styles/opening.ts'
import { rowStarts, shownCues } from '../src/styles/moments.ts'
import { runAction } from '../src/edit-actions.ts'
import { compileMix } from '../src/edit-render.ts'
import { colorOf } from '../src/grade/grade.ts'
import { hasTable, readCube, tableColor } from '../src/grade/table.ts'
import { rightToLeft } from '../src/edit-caption-canvas.ts'

const said = (text, gap = 0) => [{ start: 0, end: 60, text, words: text.split(' ').map((word, at) => ({ text: word, start: at + (at > 2 ? gap : 0), end: at + 0.9 + (at > 2 ? gap : 0) })) }]
function edit(transcript = said('we give thanks today and always')) {
  let doc = { ...newEdit({ id: 'e', name: 'Talk', now: 1 }), format: 'portrait' }
  const talk = addMedia(doc, { kind: 'video', path: 'C:/v/talk.mp4', name: 'talk.mp4', duration: 60, width: 1080, height: 1920, transcript })
  const song = addMedia(talk.doc, { kind: 'audio', path: 'C:/v/song.mp3', name: 'song.mp3', duration: 90, width: 0, height: 0, transcript: [] })
  doc = song.doc
  const track = doc.tracks[0].id
  return { ...doc, items: [0, 1, 2].map(at => ({ id: `i${at + 1}`, kind: 'clip', media: talk.id, track, start: at * 4, length: 4, sourceStart: at * 4, effects: [] }))
    .concat({ id: 'i4', kind: 'audio', media: song.id, track, start: 0, length: 12, sourceStart: 0, props: { duck: true, fadeOut: 2 } }) }
}
const plain = value => JSON.parse(JSON.stringify(value))
const base = { ...recipes[1], id: 'x', folder: 'C:\\styles\\x', transition: 'none', effect: undefined, fixed: undefined }
const all = (doc, style) => styleGroups(doc, style).filter(group => group !== 'Pacing' && group !== 'Titles')
const item = (doc, id) => doc.items.find(entry => entry.id === id)

test('an opening plays first, moves everything later once, and goes with its style', () => {
  const style = { ...base, name: 'Opens', fixed: [{ id: 'item-1', kind: 'video', file: 'start.mp4', width: 1080, height: 1920, seconds: 3, when: 'before', place: { hold: 'center', x: 0, y: 0, size: 100 } }] }
  assert.deepEqual(readStyle(JSON.parse(writeStyle(style))).left, [])
  const doc = { ...edit(), markers: [{ id: 'm1', at: 4, name: 'Here' }] }, once = styleDraft(doc, style, all(doc, style))
  assert.deepEqual([once.items.find(isOpening).start, item(once, 'i1').start, item(once, 'i4').start, once.markers[0].at], [0, 3, 3, 7])
  const twice = styleDraft(once, style, all(once, style))
  assert.deepEqual(plain(twice.items).sort((a, b) => a.id < b.id ? -1 : 1), plain(once.items).sort((a, b) => a.id < b.id ? -1 : 1))
  const none = { ...base, name: 'None' }, back = styleDraft(once, none, all(once, none))
  assert.equal(back.items.some(isOpening), false)
  assert.deepEqual([item(back, 'i1').start, back.markers[0].at], [0, 4])
  assert.equal(styleFromEdit(once, 'Again').recipe.fixed[0].when, 'before')
})

test('another style takes back what the last one gave, and nothing set by hand', () => {
  const one = { ...base, name: 'One', voice: true, master: { loudness: -16, even: 50, small: 30 }, zoom: { to: 110, x: 50, y: 40, push: 0 }, behind: { with: 'blur', edge: 10, soft: 50 }, adjust: { warmth: 12 } }
  const doc = edit(), framed = { ...doc, items: doc.items.map(entry => entry.id === 'i3' ? { ...entry, props: { scale: 130, x: 5, contrast: 7 } } : entry) }
  const dressed = styleDraft(framed, one, all(framed, one)), saved = parseEditReport(serializeEdit(dressed)).doc
  assert.deepEqual([item(dressed, 'i2').props.scale, item(dressed, 'i3').props.scale, item(dressed, 'i1').props.warmth], [110, 130, 12])
  const other = { ...base, name: 'Two' }, next = styleDraft(saved, other, all(saved, other))
  for (const key of ['scale', 'studio', 'behind', 'warmth']) assert.equal(item(next, 'i2').props[key], undefined, key)
  assert.equal(next.master, undefined)
  assert.deepEqual([item(next, 'i3').props.scale, item(next, 'i3').props.x, item(next, 'i3').props.contrast], [130, 5, 7])
  const mine = runAction('set-master', { doc: saved, time: 0, selection: [] }, { loudness: -18 }).doc
  assert.equal(styleDraft(mine, other, all(mine, other)).master.loudness, -18, 'a master changed by hand stays')
})

test('a color file is read, kept with the edit and drawn through', () => {
  const size = 3, rows = []
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) rows.push([1 - r / 2, g / 2, b / 2].join(' '))
  const table = readCube(`TITLE "Turned"\n# a note\nLUT_3D_SIZE ${size}\n${rows.join('\n')}\n`, 'turned.cube')
  assert.ok(hasTable(table))
  const near = (a, b) => assert.ok(a.every((value, at) => Math.abs(value - b[at]) < 0.01), `${a} is not ${b}`)
  near(tableColor(table)([0.25, 0.6, 0.1]), [0.75, 0.6, 0.1])
  near(colorOf({ table: { ...table, amount: 50 } })([0.2, 0.6, 0.1]), [0.5, 0.6, 0.1])
  const doc = edit(), graded = { ...doc, items: doc.items.map(entry => entry.id === 'i1' ? { ...entry, props: { grade: { table } } } : entry) }
  const text = serializeEdit(graded)
  assert.ok(Object.keys(JSON.parse(text).tables).length === 1)
  assert.deepEqual(item(parseEditReport(text).doc, 'i1').props.grade.table, table)
  for (const broken of ['', 'LUT_3D_SIZE 3\n0 0 0', 'LUT_3D_SIZE 900\n', 'hello']) assert.throws(() => readCube(broken, 'x.cube'))
})

test('a row can begin where the person wants it, and again by itself', () => {
  const ctx = { doc: edit(), time: 0, selection: [] }, { doc } = runAction('break-row', ctx, { at: 2.2 })
  const line = shownCues(doc, doc.tracks[0].id)[0]
  assert.deepEqual([...rowStarts(doc, line.words)], [2])
  assert.equal(shownCues(doc, doc.tracks[0].id).length, shownCues(ctx.doc, doc.tracks[0].id).length, 'the caption itself stays whole')
  assert.deepEqual(parseEditReport(serializeEdit(doc)).doc.rows, doc.rows)
  assert.equal(runAction('break-row', { ...ctx, doc }, { at: 2.2, join: true }).doc.rows?.length ?? 0, 0)
})

test('a long silence ends a caption and lets the music up', () => {
  const doc = edit(said('we give thanks today and always', 5)), track = doc.tracks[0].id
  assert.deepEqual(trackCaptions(doc, track).map(line => line.text), ['we give thanks', 'today and always'])
  assert.equal(spokenStretches(doc, track).length, 2)
  assert.equal(compileMix(doc).find(sound => sound.id === 'i4').duck.length, 2)
})

test('only the last song is moved to its own ending, without a fade over it', () => {
  const doc = edit(), song = item(doc, 'i4'), two = { ...doc, items: [...doc.items.filter(entry => entry !== song), { ...song, length: 5 }, { ...song, id: 'i5', start: 5, length: 7 }] }
  const ended = withEnding(two)
  assert.deepEqual(item(ended, 'i4'), item(two, 'i4'))
  assert.deepEqual([item(ended, 'i5').length, item(ended, 'i5').sourceStart, item(ended, 'i5').props.fadeOut], [7, 83, undefined])
})

test('the design of a card is an ordinary action', () => {
  const ctx = { doc: edit(), time: 0, selection: [] }, run = args => runAction('set-card-look', ctx, args).doc.cards
  const { scripture } = run({ kind: 'scripture', settings: 'hold top, y 9, size 8, color #ffeecc, page 12, said snug box, labelBelow true' })
  assert.deepEqual([scripture.place.hold, scripture.place.y, scripture.place.wide, scripture.set.color, scripture.play.page, scripture.play.said, scripture.play.labelBelow], ['top', 9, undefined, '#ffeecc', 12, 'Snug box', true])
  for (const settings of ['size 900', 'color cream', 'wobble 3', 'said loudly']) assert.throws(() => run({ kind: 'word', settings }), undefined, settings)
  assert.throws(() => run({ kind: 'nothing', settings: 'size 8' }), /cards of this edit/)
})

test('words read from the right are known as such', () => {
  assert.deepEqual([rightToLeft(['السلام', 'عليكم']), rightToLeft(['שלום']), rightToLeft(['peace', 'be']), rightToLeft(['12', '!'])], [true, true, false, false])
})

test('an edit from 3.1.0 opens, and is saved in the format that older versions know they cannot read', async () => {
  const { newEdit, parseEdit, serializeEdit } = await import('../src/edit-doc.ts')
  const before = { ...newEdit({ id: 'e1', name: 'Talk', now: 1 }), version: 5 }
  const read = parseEdit(JSON.stringify(before))
  assert.equal(read.name, 'Talk')
  assert.equal(JSON.parse(serializeEdit(read)).version, 7)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { addMedia, addText, newEdit, parseEdit, placeMedia, serializeEdit, setFormat, trackCaptions, addTrack, updateText } from '../src/edit-doc.ts'
import { readStyle, recipes, styleDraft, styleGroups, writeStyle } from '../src/edit-styles.ts'
import { actionById, runAction } from '../src/edit-actions.ts'
import { toolList } from '../src/agent-tools/catalog.ts'
import { setProps } from '../src/edit-render.ts'
import { outsideSafe, placePicture, placeText, readPlace, SAFE, sizeFor } from '../src/styles/place.ts'
import { isFixed } from '../src/styles/fixed.ts'
import { moveStyles, presetKey } from '../src/styles/store.ts'
import { breakLines, CARDS, cardItem, scriptureToCheck, showWordsAs, shownCues, trackCards } from '../src/styles/moments.ts'
import { brokenText, cardOf, showLineAs, writeBroken } from '../src/styles/caption-lines.ts'
import { wrapWords } from '../src/styles/card-canvas.ts'
import { fontName, isOwnFont, readFonts } from '../src/styles/font-names.ts'

const said = 'This year is twenty twenty seven and the Lord is my shepherd I shall not want today'.split(' ')
function edit(format = 'portrait') {
  let doc = { ...newEdit({ id: 'styles', name: 'My talk', now: 0 }), format }
  const words = said.map((text, at) => ({ text, start: at, end: at + 0.8 }))
  const added = addMedia(doc, { kind: 'video', path: 'talk.mp4', name: 'talk', duration: 40, width: 1920, height: 1080, transcript: [{ start: 0, end: 8.8, text: said.slice(0, 9).join(' '), words: words.slice(0, 9) }, { start: 9, end: 16.8, text: said.slice(9).join(' '), words: words.slice(9) }] })
  doc = placeMedia(added.doc, added.id, { track: added.doc.tracks[0].id, start: 0 }).doc
  return doc
}
const still = doc => { const { updatedAt: _u, ...rest } = doc; return JSON.parse(JSON.stringify(rest)) }
const tag = { id: 'tag', kind: 'text', text: 'Studio', title: 'Name tag', when: 'all', place: { hold: 'top-left', x: 0, y: 0, size: 5 } }
const logo = { id: 'logo', kind: 'picture', file: 'logo.png', width: 600, height: 200, when: 'end', seconds: 4, place: { hold: 'bottom-right', x: 2, y: 3, size: 10, tall: { hold: 'bottom' } } }
const mine = { ...recipes[0], name: 'Mine', category: 'Saved', folder: 'C:\\styles\\a', fixed: [tag, logo] }
const apply = (doc, recipe) => styleDraft(doc, recipe, styleGroups(doc, recipe).filter(group => group !== 'Pacing'))

test('every built-in style works on tall and wide without changing the shape, and twice is the same as once', () => {
  for (const format of ['portrait', 'landscape']) for (const recipe of recipes) {
    const doc = edit(format)
    const once = apply(doc, recipe)
    assert.equal(once.format, format, recipe.name)
    assert.deepEqual(outsideSafe(once).map(item => item.text), [], `${recipe.name} ${format}`)
    assert.deepEqual(still(apply(once, recipe)), still(once), `${recipe.name} twice`)
  }
})

test('another style replaces what the one before it put there, and only that', () => {
  const vignette = recipes.find(recipe => recipe.effect), plain = recipes.find(recipe => !recipe.effect && !recipe.closing)
  const first = apply(edit(), { ...vignette, closing: true, fixed: [tag] })
  assert.ok(first.items.some(isFixed))
  const second = apply(first, plain)
  assert.ok(!second.items.some(isFixed))
  assert.deepEqual(second.items.filter(item => item.kind === 'clip').flatMap(item => item.effects), [])
  assert.equal(second.items.filter(item => item.kind === 'text').length, 1)
  assert.deepEqual(still(second).items.map(item => item.props), still(apply(edit(), plain)).items.map(item => item.props))
})

test('what the person added, changed or locked stays as it is', () => {
  let doc = apply(edit(), mine)
  const shown = doc.items.find(item => item.by?.part === 'fixed:tag')
  doc = updateText(doc, shown.id, { text: 'My own words' })
  const layer = addTrack(doc)
  const added = addText(layer.doc, { track: layer.id, start: 1 }, 'Hand made', 2)
  doc = setProps(added.doc, added.id, { x: 30, y: 30, font: 'Impact' })
  const again = apply(doc, { ...mine, fixed: [{ ...tag, text: 'Other' }] })
  assert.equal(again.items.filter(item => item.by?.part === 'fixed:tag').length, 1)
  assert.equal(again.items.find(item => item.id === shown.id).text, 'My own words')
  assert.deepEqual([again.items.find(item => item.id === added.id).props.x, again.items.find(item => item.id === added.id).text], [30, 'Hand made'])
  const clip = edit().items[0]
  const wanted = { ...edit(), items: [{ ...clip, effects: [recipes.find(recipe => recipe.effect).effect] }] }
  const kept = apply(apply(wanted, recipes.find(recipe => recipe.effect)), recipes.find(recipe => !recipe.effect))
  assert.equal(kept.items.find(item => item.kind === 'clip').effects.length, 1, 'an effect the person chose stays')
})

test('fixed items hold on to their corner in both shapes and move when the shape changes', () => {
  const tall = apply(edit(), mine)
  const wide = setFormat(tall, 'landscape')
  for (const [doc, format] of [[tall, 'portrait'], [wide, 'landscape'], [setFormat(wide, 'portrait'), 'portrait']]) {
    const picture = doc.items.find(item => item.by?.part === 'fixed:logo')
    const { fit, scale, x, y } = placePicture(logo.place, format, 600, 200)
    assert.deepEqual([picture.props.fit, picture.props.scale, picture.props.x, picture.props.y], [fit, scale, x, y])
  }
  // The same height in pixels, since both are measured against the shorter side.
  const high = (doc, h, w) => Math.min(w / 3, h) * doc.items.find(item => item.by?.part === 'fixed:logo').props.scale / 100
  assert.ok(Math.abs(high(tall, 1920, 1080) - high(wide, 1080, 1920)) < 1)
  const text = [tall, wide].map(doc => doc.items.find(item => item.by?.part === 'fixed:tag').props.size)
  assert.ok(Math.abs(text[0] * 1920 - text[1] * 1080) < 20)
  assert.equal(tall.items.find(item => item.by?.part === 'fixed:logo').start, 36)
  const read = parseEdit(serializeEdit(tall))
  assert.deepEqual(still(read), still(tall))
})

test('something the person placed stays when the shape changes and is listed when it falls outside', () => {
  const added = addText(addTrack(edit()).doc, { track: 't2', start: 0 }, 'A rather long line of words', 2)
  const doc = setProps(added.doc, added.id, { x: 0, size: 30 })
  assert.deepEqual(outsideSafe(doc), [])
  const moved = setProps(doc, added.id, { x: 44 })
  assert.deepEqual(outsideSafe(moved).map(item => item.id), [added.id])
  assert.equal(setFormat(moved, 'landscape').items.find(item => item.id === added.id).props.x, 44)
})

test('places stay inside the safe area however far they are pushed', () => {
  for (const format of ['portrait', 'landscape']) for (const hold of ['top-left', 'top', 'right', 'center', 'bottom-right']) for (const size of [1, 12, 60]) for (const x of [-100, 0, 100]) for (const ratio of [0.2, 1, 8]) {
    const [w, h] = format === 'portrait' ? [1080, 1920] : [1920, 1080]
    const p = placePicture({ hold, x, y: x, size }, format, ratio * 100, 100)
    const high = Math.min(w / ratio, h) * p.scale / 100, wide = high * ratio
    assert.ok(w * (0.5 + p.x / 100) - wide / 2 >= w * SAFE - 2 && w * (0.5 + p.x / 100) + wide / 2 <= w * (1 - SAFE) + 2, `${format} ${hold} ${size} ${x} ${ratio}`)
    assert.ok(h * (0.5 + p.y / 100) - high / 2 >= h * SAFE - 2 && h * (0.5 + p.y / 100) + high / 2 <= h * (1 - SAFE) + 2)
  }
  assert.equal(placeText({ hold: 'top-right', x: 0, y: 0, size: 5 }, 'portrait').align, 'Right')
  assert.equal(sizeFor('landscape', 56), 56)
  assert.equal(readPlace({ hold: 'nowhere', size: 5 }), undefined)
  assert.deepEqual(readPlace({ hold: 'top', size: 5, tall: { size: 999, x: 4 } }), { hold: 'top', x: 0, y: 0, size: 5, tall: { x: 4 } })
})

test('a style file is read and written without loss, and a bad part is named and left out', () => {
  const full = { ...mine, cards: { word: CARDS.word }, fonts: [{ name: 'Own-Brand', file: 'Brand.otf' }] }
  const { recipe, left } = readStyle(JSON.parse(writeStyle(full)))
  assert.deepEqual(left, [])
  const { folder: _folder, ...kept } = full
  assert.deepEqual({ ...recipe, art: 0 }, { ...JSON.parse(JSON.stringify(kept)), art: 0 })
  const bad = readStyle({ ...JSON.parse(writeStyle(full)), fixed: [tag, { ...logo, file: '../../secret.png' }, { ...tag, id: 'x', title: 'None' }], cards: { word: { title: 'x' }, number: CARDS.number }, fonts: [{ name: 'Arial', file: 'a.exe' }] })
  assert.deepEqual(bad.left.sort(), ['cards', 'fixed items', 'fonts'])
  assert.deepEqual(bad.recipe.fixed.map(entry => entry.id), ['tag'])
  assert.deepEqual(Object.keys(bad.recipe.cards), ['number'])
  const old = readStyle({ version: 1, name: 'Old', shot: 3, transition: 'none', filter: '', title: 'Bold', caption: 'Highlight', portrait: true })
  assert.deepEqual([old.recipe.version, 'portrait' in old.recipe, old.left], [2, false, []])
})

test('old styles move to the folder once, in order, and the old copy is kept', async () => {
  const store = new Map([[presetKey, 'old']])
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }
  let files = [], fail = false
  const io = { list: async () => [...files].reverse(), save: async (id, json) => { if (fail) throw Error('disk'); const kept = { id, folder: id, json }; files.push(kept); return kept } }
  const old = ['New', 'Older', 'Oldest'].map(name => ({ ...recipes[0], name }))
  let next = 0
  fail = true
  await assert.rejects(moveStyles(io, storage, old, () => `id${next++}`))
  fail = false
  const moved = await moveStyles(io, storage, old, () => `id${next++}`)
  assert.deepEqual(moved.map(entry => JSON.parse(entry.json).name), ['New', 'Older', 'Oldest'])
  files = files.slice(1)
  assert.equal((await moveStyles(io, storage, old, () => 'again')).length, 2, 'a style deleted later does not come back')
  assert.equal(store.get(presetKey), 'old')
})

test('spoken words become a card in place of the caption and follow cuts', () => {
  let doc = showWordsAs(edit(), 3, 5.8, { as: 'number', shown: '2027' })
  doc = showWordsAs(doc, 7, 14.8, { as: 'scripture', head: 'Psalm 23:1' })
  const cards = trackCards(doc, 't1')
  assert.deepEqual(cards.map(cue => [cue.card.as, cue.start, cue.text]), [['number', 3, 'twenty twenty seven'], ['scripture', 7, 'the Lord is my shepherd I shall not']])
  const shown = shownCues(doc, 't1')
  for (const [at, cue] of shown.entries()) if (at) assert.ok(cue.start >= shown[at - 1].end - 1e-6, 'nothing shows over a card')
  assert.equal(trackCaptions(doc, 't1').map(cue => cue.text).join(' '), said.join(' '), 'no word is lost from the captions that are saved to a file')
  assert.equal(cardItem(doc, cards[0], 't1').text, '2027')
  assert.match(cardItem(doc, cards[1], 't1').text, /^Psalm 23:1\nthe Lord/)
  assert.deepEqual(scriptureToCheck(doc).map(verse => verse.reference), ['Psalm 23:1'])
  const cut = runAction('delete-range', { doc, time: 0, selection: [] }, { start: 0, end: 2.9 }).doc
  assert.ok(Math.abs(trackCards(cut, 't1')[0].start - 0.1) < 0.01)
  assert.deepEqual(still(parseEdit(serializeEdit(doc))), still(doc))
  assert.equal(showWordsAs(doc, 3, 5.8, { as: 'normal' }).moments.length, 1)
  assert.throws(() => showWordsAs(doc, 7, 14, { as: 'scripture', shown: 'Written from memory' }), /words that were said/)
  assert.throws(() => showWordsAs(doc, 30, 31, { as: 'word' }), /Nobody speaks/)
})

test('caption lines break where they are told and join again', () => {
  const doc = breakLines(edit(), [2.1])
  assert.deepEqual(trackCaptions(doc, 't1').slice(0, 2).map(cue => cue.text), ['This year', 'is twenty twenty seven and the'])
  assert.equal(breakLines(doc, [2.1], true).breaks, undefined)
  const typed = writeBroken(edit(), 'm1', 0, 'This year\nis twenty twenty seven\nand the Lord')
  assert.deepEqual(trackCaptions(typed, 't1').slice(0, 2).map(cue => cue.text), ['This year', 'is twenty twenty seven'])
  assert.equal(brokenText(typed, 'm1', typed.media[0].transcript[0]), 'This year\nis twenty twenty seven\nand the Lord')
  assert.equal(writeBroken(typed, 'm1', 0, typed.media[0].transcript[0].text).breaks, undefined)
})

test('a line or the picked words of it show as a card by hand', () => {
  const doc = edit(), cue = doc.media[0].transcript[0]
  assert.equal(cardOf(showLineAs(doc, 'm1', cue, 'scripture'), 'm1', cue).card, cue.text)
  const some = showLineAs(doc, 'm1', cue, 'word', [6, 9])
  assert.equal(cardOf(some, 'm1', cue).card, 'year')
  assert.equal(cardOf(showLineAs(some, 'm1', cue, 'number'), 'm1', cue).card, 'year', 'another kind keeps the words')
  assert.equal(showLineAs(some, 'm1', cue, 'normal').moments, undefined)
})

test('a style brings its cards and fonts, and the next one takes the cards away', () => {
  const doc = edit()
  const own = { ...mine, cards: { word: { ...CARDS.word, set: { color: '#ff0000' } } }, fonts: [{ name: 'Own-Brand', file: 'Brand.otf' }], titleSet: { font: 'Own-Brand' } }
  const styled = apply(doc, own)
  assert.equal(styled.cards.word.set.color, '#ff0000')
  assert.deepEqual(styled.fonts, [{ name: 'Own-Brand', path: 'C:\\styles\\a\\files\\Brand.otf' }])
  assert.deepEqual(still(parseEdit(serializeEdit(styled))), still(styled))
  assert.equal(apply(styled, recipes[1]).cards, undefined)
})

test('own fonts have safe names', () => {
  assert.equal(fontName('My "Font" (Bold).otf'), 'Own-My-Font-Bold')
  for (const name of ['☃.ttf', '.ttf', 'a'.repeat(200) + '.ttf']) assert.ok(isOwnFont(fontName(name)))
  assert.equal(readFonts([{ name: 'Arial', path: 'a.ttf' }, { name: 'Own-A', path: 'a.exe' }]), undefined)
})

test('words wrap to the room they have', () => {
  const words = [30, 30, 30, 120, 10].map(wide => ({ wide }))
  assert.deepEqual(wrapWords(words, 70, 5).map(row => row.length), [2, 1, 1, 1])
})

test('cards and line breaks are there for the person and for the assistant', () => {
  const tools = new Set(toolList(true).map(tool => tool.name))
  for (const id of ['show-words-as', 'break-lines', 'apply-style', 'set-title-style', 'set-typography']) { assert.ok(actionById(id), id); assert.ok(tools.has(id), id) }
})

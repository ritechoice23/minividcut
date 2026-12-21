import test from 'node:test'
import assert from 'node:assert/strict'
import { properties } from '../src/edit-properties.ts'
import { ACTIONS, runAction } from '../src/edit-actions.ts'
import { addMedia, addText, newEdit, placeMedia } from '../src/edit-doc.ts'
import { creditLines, creditsText } from '../src/edit-credits.ts'

const withText = () => {
  const made = addText(newEdit({ id: 'e', name: 'Trip', now: 1 }), { track: 't1', start: 0 }, 'Hello', 3)
  return { doc: made.doc, id: made.id }
}
const findItem = (doc, id) => doc.items.find(item => item.id === id)

test('lettering properties are checked', () => {
  assert.deepEqual(properties({ weight: 'Bold', align: 'Left', italic: true, tracking: 5, outline: 10, outlineColor: '#112233', boxOpacity: 60, boxColor: '#000000' }).weight, 'Bold')
  assert.throws(() => properties({ weight: 'Heavy' }))
  assert.throws(() => properties({ outline: 99 }))
  assert.throws(() => properties({ boxColor: 'red' }))
})

test('the assistant and the buttons style lettering through one action', () => {
  assert.ok(ACTIONS.some(action => action.id === 'set-typography'))
  const { doc, id } = withText()
  const result = runAction('set-typography', { doc, time: 0, selection: [] }, { item: id, weight: 'Black', italic: true, outline: 8, boxOpacity: 70 })
  const props = findItem(result.doc, id).props
  assert.equal(props.weight, 'Black')
  assert.equal(props.italic, true)
  assert.equal(props.boxColor, '#000000', 'a box gets a colour when none was chosen')
  const cleared = runAction('set-typography', { doc: result.doc, time: 0, selection: [] }, { item: id, boxOpacity: 0, outline: 0, italic: false })
  const after = findItem(cleared.doc, id).props
  assert.equal(after.boxOpacity, undefined)
  assert.equal(after.outline, undefined)
  assert.equal(after.italic, undefined)
  assert.throws(() => runAction('set-typography', { doc, time: 0, selection: [] }, { item: id, outline: 99 }), /goes from 0 to 30/)
  assert.throws(() => runAction('set-typography', { doc, time: 0, selection: [] }, { item: id }), /Say what to change/)
})

test('a sound that needs a credit is credited once, only while it is used', () => {
  const base = newEdit({ id: 'e', name: 'Trip', now: 1 })
  const sound = addMedia(base, { kind: 'audio', path: 'C:/a.mp3', name: 'a', duration: 5, width: 0, height: 0, credit: '“a” by sam (Freesound, CC BY) https://freesound.org/s/1/' })
  assert.deepEqual(creditLines(sound.doc), [], 'unused sounds are not credited')
  assert.equal(creditsText(sound.doc), '')
  const placed = placeMedia(sound.doc, sound.id, { track: 't1', start: 0 })
  assert.equal(creditLines(placed.doc).length, 1)
  const twice = placeMedia(placed.doc, sound.id, { track: 't1', start: 10 })
  assert.equal(creditLines(twice.doc).length, 1, 'the same credit is listed once')
  assert.match(creditsText(twice.doc), /^Sounds used in “Trip”\n\n• “a” by sam/)
})

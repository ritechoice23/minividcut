import test from 'node:test'
import assert from 'node:assert/strict'
import { newEdit, addMedia, placeMedia, editDuration, serializeEdit, parseEdit, splitAt } from '../src/edit-doc.ts'
import { recipes, styleDraft, styleGroups, draftCopy } from '../src/edit-styles.ts'
import { toolDraft } from '../src/edit-tools.ts'

function sample(speech = false) {
  const d = addMedia(newEdit({ id: 'e1', name: 'Test', now: 1 }), {
    kind: 'video',
    path: 'film.mp4',
    name: 'Film',
    duration: 48,
    width: 640,
    height: 480,
    transcript: speech
      ? [
          {
            start: 2,
            end: 8,
            text: 'Stay here',
            words: [
              { start: 2, end: 3, text: 'Stay' },
              { start: 6, end: 6.9, text: 'here' },
            ],
          },
        ]
      : [],
  })
  let doc = placeMedia(d.doc, d.id, { track: 't1', start: 0 }).doc
  for (let j = 1; j < 7; j++) doc = splitAt(doc, 'i' + j, j * 7)
  return doc
}
for (const recipe of recipes)
  test(recipe.name + ' survives saving and creates independent edits', () => {
    const source = sample()
    const before = serializeEdit(source)
    const groups = styleGroups(source, recipe)
    assert.ok(!groups.includes('Mix') && !groups.includes('Captions'))
    const draft = styleDraft(source, recipe, groups)
    assert.equal(serializeEdit(source), before)
    const copy = draftCopy(draft, 'Styled', 'copy', 2)
    assert.equal(copy.id, 'copy')
    assert.deepEqual(parseEdit(serializeEdit(copy)), copy)
    assert.equal(copy.items[0].props.filter, recipe.filter)
    assert.equal(copy.items.filter((x) => x.transition).length, recipe.transition === 'none' ? 0 : 6)
    assert.equal(
      copy.items.some((i) => i.kind === 'text'),
      true,
    )
    assert.ok(editDuration(copy) <= 48)
  })
test('partial selection keeps original grade and protected speech', () => {
  const source = sample(true)
  const draft = styleDraft(source, recipes[0], ['Pacing', 'Captions'])
  assert.equal(draft.items[0].length, 7)
  assert.equal(draft.items[0].props.filter, undefined)
  assert.equal(draft.items[0].props.caption, 'Serif')
  source.tracks[0].locked = true
  assert.throws(() => styleDraft(source, recipes[0], ['Color']), /Unlock/)
})
test('local tools require evidence and do not mutate the original', () => {
  const doc = sample(true)
  assert.equal(toolDraft(doc, 'Write a title', 'i1').items.at(-1).text, 'Stay here')
  assert.equal(toolDraft(doc, 'Clean up dialogue', null).items[0].props.enhance, true)
  assert.equal(doc.items[0].props, undefined)
  assert.throws(() => toolDraft(sample(), 'Highlight captions', null), /Transcribe/)
})

test('presets decide their own behaviour; none of it depends on a name', () => {
  const travel = recipes.find(r => r.name === 'Travel film')
  const saved = { ...travel, name: 'My own cut', category: 'Saved' }
  const doc = sample()
  const a = styleDraft(doc, travel, ['Pacing', 'Color'])
  const b = styleDraft(doc, saved, ['Pacing', 'Color'])
  assert.equal(editDuration(a), editDuration(b))
  assert.ok(a.items.some(i => i.kind === 'clip' && i.effects.includes('vignette')))
  assert.ok(b.items.some(i => i.kind === 'clip' && i.effects.includes('vignette')))
})
test('a preset without an effect leaves the footage effects alone', () => {
  const plain = recipes.find(r => r.name === 'Documentary')
  const out = styleDraft(sample(), plain, ['Color'])
  assert.ok(out.items.filter(i => i.kind === 'clip').every(i => i.effects.length === 0))
})

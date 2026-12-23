import assert from 'node:assert/strict'
import test from 'node:test'
import { editDuration } from '../src/edit-doc.ts'
import { recipes } from '../src/edit-styles.ts'
import { hasArt } from '../src/style-art.ts'
import { artName, styleDetails, styleSample } from '../src/style-sample.ts'

test('every style has a scene of its own and a sample made by the real style code', () => {
  const seen = new Set()
  for (const recipe of recipes) {
    assert.ok(hasArt(recipe.name), recipe.name)
    const { doc, seconds, still, pictures } = styleSample(recipe)
    const shots = doc.items.filter(item => item.kind === 'clip')
    assert.equal(shots.length, 3)
    for (const shot of shots) {
      assert.equal(shot.props.filter, recipe.filter)
      assert.equal(shot.props.caption, recipe.caption)
      if (recipe.effect) assert.ok(shot.effects.includes(recipe.effect))
      seen.add(pictures.get(shot.id))
    }
    assert.equal(shots[1].transition?.kind ?? 'none', recipe.transition)
    assert.equal(doc.items.find(item => item.kind === 'text').props.title, recipe.title)
    assert.equal(doc.format, recipe.portrait ? 'portrait' : 'landscape')
    assert.ok(Math.abs(editDuration(doc) - seconds) < 0.001)
    assert.ok(still > 0 && still < shots[0].length)
  }
  assert.equal(seen.size, recipes.length * 3)
})

test('a saved style borrows the scene of the one it came from', () => {
  assert.equal(artName({ ...recipes[1], name: 'Mine', art: 'Podcast studio' }), 'Podcast studio')
  assert.equal(artName({ ...recipes[0], name: 'Mine' }), 'Travel film')
  assert.equal(artName({ ...recipes[0], name: 'Mine', filter: 'Noir' }), 'Travel film')
})

test('a style is described in plain words', () => {
  const details = Object.fromEntries(styleDetails(recipes[0]).map(({ label, value }) => [label, value]))
  assert.equal(details.Pace, 'Steady: a new shot about every 4.5 seconds, on the beat of your music')
  assert.equal(details['Between shots'], 'Crossfade')
  assert.equal(details.Length, 'Aims for about 30 seconds')
})

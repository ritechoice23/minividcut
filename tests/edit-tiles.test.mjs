import assert from 'node:assert/strict'
import test from 'node:test'
import { captionTargets, tileAction } from '../src/edit-tiles.ts'

test('only Styles say Preview; the tiles that change the edit say so', () => {
  assert.deepEqual(tileAction('Styles', 'Bold'), { verb: 'Preview', title: 'Preview Bold without changing the edit', commits: false })
  for (const tab of ['Effects', 'Transitions', 'Filters', 'Captions', 'Text', 'Stickers', 'Audio']) {
    const action = tileAction(tab, 'Thing')
    assert.notEqual(action.verb, 'Preview', tab)
    assert.equal(action.commits, true, tab)
  }
})

test('the Captions tile says it reaches every clip, and SRT only exports', () => {
  assert.match(tileAction('Captions', 'Soft box').title, /every clip/)
  assert.equal(tileAction('Captions', 'SRT').commits, false)
  assert.equal(tileAction('Captions', 'SRT').verb, 'Export')
  assert.equal(tileAction('Text', 'Bold').verb, 'Add')
})

test('a caption look goes to every clip, or to the selected one when that is asked for', () => {
  assert.deepEqual(captionTargets(['a', 'b', 'c'], 'b', 'one'), ['b'])
  assert.deepEqual(captionTargets(['a', 'b', 'c'], 'b'), ['a', 'b', 'c'])
  assert.deepEqual(captionTargets(['a', 'b', 'c'], null, 'one'), ['a', 'b', 'c'])
  assert.deepEqual(captionTargets(['a', 'b'], 'title-1', 'one'), ['a', 'b'])
  assert.match(tileAction('Captions', 'Bold', true).title, /selected clip/)
  assert.match(tileAction('Captions', 'Bold').title, /every clip/)
})

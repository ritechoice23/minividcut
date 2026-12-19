import assert from 'node:assert/strict'
import test from 'node:test'
import { tileAction } from '../src/edit-tiles.ts'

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

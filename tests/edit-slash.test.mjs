import test from 'node:test'
import assert from 'node:assert/strict'
import { slashMatches, slashQuery, translateLanguage } from '../src/edit-slash.ts'

const tools = [
  { name: 'Tighten speech', hint: 'Cut fillers, retakes and long pauses' },
  { name: 'Highlight captions', hint: 'Time words and fit lines to the frame' },
  { name: 'Translate captions', hint: 'Then type a language' },
]

test('only a leading slash asks for tools', () => {
  assert.equal(slashQuery('/'), '')
  assert.equal(slashQuery('/Capt'), 'capt')
  assert.equal(slashQuery('cut the part about and/or'), null)
  assert.equal(slashQuery('/capt\nmore'), null)
  assert.equal(slashQuery('/translate French'), null)
})

test('typing narrows the list, names that start with it first', () => {
  assert.equal(slashMatches(tools, '').length, 3)
  assert.deepEqual(slashMatches(tools, 'captions').map(t => t.name), ['Highlight captions', 'Translate captions'])
  assert.deepEqual(slashMatches(tools, 'translate').map(t => t.name), ['Translate captions'])
  assert.deepEqual(slashMatches(tools, 'long pauses').map(t => t.name), ['Tighten speech'])
  assert.deepEqual(slashMatches(tools, 'zzz'), [])
})

test('/translate carries its language', () => {
  assert.equal(translateLanguage('/translate French'), 'French')
  assert.equal(translateLanguage('/translate'), '')
  assert.equal(translateLanguage('translate this to French'), null)
  assert.equal(translateLanguage('/translated'), null)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { newestReadable } from '../src/earlier-version.ts'
import { openSavedEdit } from '../src/edit-storage.ts'
import { newEdit } from '../src/edit-doc.ts'

const saved = name => JSON.stringify(newEdit({ id: 'e1', name, now: 1 }))

test('the newest version that opens is offered, past any that are damaged too', () => {
  const versions = [{ at: 30, json: saved('newest').slice(0, 40) }, { at: 20, json: saved('middle') }, { at: 10, json: saved('oldest') }]
  const found = newestReadable(versions, raw => openSavedEdit(raw, 'e1'))
  assert.equal(found.version.at, 20)
  assert.equal(found.opened.name, 'middle')
  assert.equal(newestReadable([], () => ({})), null)
  assert.equal(newestReadable(versions, raw => openSavedEdit(raw, 'another')), null)
})

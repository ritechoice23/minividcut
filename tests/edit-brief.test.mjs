import test from 'node:test'
import assert from 'node:assert/strict'
import { briefPrompt, cleanBrief, defaultBrief, MAX_NOTES } from '../src/edit-brief.ts'

test('a brief becomes one ordinary request for the assistant', () => {
  const prompt = briefPrompt({ ...defaultBrief(), pacing: 'fast', notes: 'a warm travel recap' })
  assert.match(prompt, /vertical \(9:16\)/)
  assert.match(prompt, /fast and punchy/)
  assert.match(prompt, /Cut dead air/)
  assert.match(prompt, /Add captions/)
  assert.match(prompt, /a warm travel recap/)
})

test('choices turn off what they say they turn off', () => {
  const prompt = briefPrompt({ format: 'landscape', pacing: 'relaxed', captions: false, tighten: false, notes: '' })
  assert.match(prompt, /wide \(16:9\)/)
  assert.match(prompt, /do not cut anything/)
  assert.match(prompt, /Do not add captions/)
  assert.doesNotMatch(prompt, /in their head|What the person has in mind/)
})

test('a saved or typed brief is cleaned before it is used', () => {
  assert.deepEqual(cleanBrief(null), defaultBrief())
  assert.deepEqual(cleanBrief('nonsense'), defaultBrief())
  const messy = cleanBrief({ format: 'square', pacing: 'warp', captions: 'yes', tighten: false, notes: '  line one\n\nline two\u0007  ' + 'x'.repeat(1000) })
  assert.equal(messy.format, 'portrait')
  assert.equal(messy.pacing, 'balanced')
  assert.equal(messy.captions, true)
  assert.equal(messy.tighten, false)
  assert.ok(messy.notes.startsWith('line one line two'))
  assert.equal(messy.notes.length, MAX_NOTES)
})

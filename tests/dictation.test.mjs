import assert from 'node:assert/strict'
import test from 'node:test'
import { addWords, dictationText, loudness, rememberedMicrophone, rememberMicrophone } from '../src/dictation.ts'

test('spoken words go after what was typed, and it says so when they do not fit', () => {
  assert.deepEqual(addWords('', 'make it shorter', 100), { text: 'make it shorter', cut: false })
  assert.deepEqual(addWords('Please ', 'make it shorter', 100), { text: 'Please make it shorter', cut: false })
  assert.deepEqual(addWords('ab', 'cdef', 5), { text: 'ab cd', cut: true })
})

test('each way a take can end is told apart', () => {
  assert.equal(dictationText({ words: 'hello', silent: false }), undefined)
  assert.match(dictationText({ words: 'hello', silent: false, ended: 'This microphone was disconnected.' }), /disconnected\. This is what I heard/)
  assert.match(dictationText({ words: '', silent: true }), /muted/)
  assert.match(dictationText({ words: '', silent: false }), /didn’t catch/)
})

test('a normal voice reaches the upper half of the meter and silence stays at nothing', () => {
  assert.equal(loudness(0), 0)
  assert.ok(loudness(0.1) > 0.5 && loudness(0.1) < 0.7)
  assert.equal(loudness(1), 1)
  assert.equal(loudness(0.00001), 0)
})

test('without storage the usual microphone is used', () => {
  rememberMicrophone('USB')
  assert.equal(rememberedMicrophone(), undefined)
})

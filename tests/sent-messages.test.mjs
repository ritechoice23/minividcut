import test from 'node:test'
import assert from 'node:assert/strict'
import { recallMessage, sentMessages } from '../src/sent-messages.ts'

const end = text => ({ start: text.length, end: text.length })
/** Presses keys in a box, the way the chat does. */
function box(sent, text = '') {
  let now = null
  return {
    get text() { return text },
    type(next) { text = next },
    press(step, caret = end(text)) {
      const next = recallMessage(sent, now, text, caret, step)
      if (next) { now = next; text = next.text }
      return !!next
    },
  }
}

test('only what the person sent comes back, and a repeat counts once', () => {
  assert.deepEqual(sentMessages([{ who: 'me', text: 'a' }, { who: 'ai', text: 'x' }, { who: 'me', text: 'a' }, { card: {} }, { who: 'me', text: 'b' }, { who: 'me', text: 'a' }]), ['a', 'b', 'a'])
})

test('Up goes back one message at a time, and Down returns to what was being written', () => {
  const chat = box(['one', 'two', 'three'], 'half an idea')
  for (const text of ['three', 'two', 'one']) { assert.ok(chat.press('up')); assert.equal(chat.text, text) }
  assert.equal(chat.press('up'), false)
  assert.equal(chat.text, 'one')
  for (const text of ['two', 'three', 'half an idea']) { assert.ok(chat.press('down')); assert.equal(chat.text, text) }
  assert.equal(chat.press('down'), false)
})

test('nothing sent yet, a marked text or a caret in the middle leave the keys alone', () => {
  assert.equal(box([]).press('up'), false)
  assert.equal(box(['one'], 'abc').press('up', { start: 0, end: 3 }), false)
  assert.equal(box(['one'], 'abc').press('up', { start: 1, end: 1 }), false)
  const lines = box(['one'], 'first line\nsecond line')
  assert.equal(lines.press('up'), false)
  assert.ok(lines.press('up', { start: 0, end: 0 }))
  assert.ok(lines.press('down'))
  assert.equal(lines.text, 'first line\nsecond line')
})

test('a long message with several lines can be passed by, and a changed one is kept as the draft', () => {
  const chat = box(['one', 'a\nb'])
  chat.press('up')
  assert.ok(chat.press('up'))
  assert.equal(chat.text, 'one')
  chat.type('one more')
  assert.ok(chat.press('up'))
  assert.equal(chat.text, 'a\nb')
  chat.press('down')
  assert.equal(chat.text, 'one more')
})

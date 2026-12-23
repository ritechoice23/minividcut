import assert from 'node:assert/strict'
import test from 'node:test'
import { createSpeechQueue } from '../src/clips/speech-queue.ts'

test('requests take turns in the order they were made', async () => {
  const queue = createSpeechQueue()
  const order = []
  let release
  const first = queue.run('captions', () => new Promise(resolve => { release = resolve; order.push('captions starts') }))
  const second = queue.run('title', async () => { order.push('title starts'); return 'title' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(order, ['captions starts'])
  assert.equal(queue.owner(), 'captions')
  release('done')
  assert.equal(await first, 'done')
  assert.equal(await second, 'title')
  assert.deepEqual(order, ['captions starts', 'title starts'])
  assert.equal(queue.owner(), null)
})

test('a failed request does not stop the next one', async () => {
  const queue = createSpeechQueue()
  const failed = queue.run('moments', async () => { throw new Error('no model') })
  const next = queue.run('listen', async () => queue.owner())
  await assert.rejects(failed, /no model/)
  assert.equal(await next, 'listen')
  assert.equal(queue.owner(), null)
})

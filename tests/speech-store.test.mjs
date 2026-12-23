import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

const saved = new Map()
globalThis.localStorage = {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, String(value)),
}
const { AUTO_TITLES_KEY, initialSpeech, momentCache, setTranscriptRevision, speech } = await import('../src/clips/speech-store.ts')

beforeEach(() => { saved.clear(); speech.setState(initialSpeech(), true) })
const get = () => speech.getState()

test('nothing is being heard at first', () => {
  assert.equal(get().listening, null)
  assert.equal(get().transcriptRevision, 0)
  assert.equal(get().autoTitles, false)
})

test('automatic titles stay on once turned on', () => {
  saved.set(AUTO_TITLES_KEY, 'on')
  assert.equal(initialSpeech().autoTitles, true)
})

test('a changed transcript bumps the revision the screen watches', () => {
  setTranscriptRevision(value => value + 1)
  setTranscriptRevision(value => value + 1)
  assert.equal(get().transcriptRevision, 2)
})

test('the heard transcript starts empty and belongs to no video yet', () => {
  assert.equal(momentCache.current.revision, 0)
  assert.deepEqual(momentCache.current.batches, [])
  assert.equal(momentCache.current.matches.size, 0)
})

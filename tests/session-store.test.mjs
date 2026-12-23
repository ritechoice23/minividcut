import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import {
  emptySession, selectBaseName, selectDuration, selectHasSource, selectSourceSpan, session, setLinkProgress, setLoading,
  setSource,
} from '../src/clips/session-store.ts'

beforeEach(() => session.setState(emptySession(), true))
const get = () => session.getState()
const video = (more = {}) => ({ path: 'C:/v/talk.final.mp4', name: 'talk.final.mp4', duration: 60, width: 1920, height: 1080, ...more })

test('nothing is open at first', () => {
  assert.equal(get().source, null)
  assert.equal(selectHasSource(get()), false)
  assert.equal(selectDuration(get()), 0)
  assert.equal(selectBaseName(get()), '')
})

test('setters take a value or an update, like React state', () => {
  setLoading(true)
  assert.equal(get().loading, true)
  setLoading(value => !value)
  assert.equal(get().loading, false)
})

test('setting the same value leaves the state as it was, so nothing redraws', () => {
  const before = get()
  setLoading(false)
  assert.equal(get(), before)
})

test('the open video gives its length and its name without the extension', () => {
  setSource(video())
  assert.equal(selectHasSource(get()), true)
  assert.equal(selectDuration(get()), 60)
  assert.equal(selectBaseName(get()), 'talk.final')
})

test('a video still downloading spans its expected length on the timeline', () => {
  setSource(video({ duration: 20, partial: true }))
  setLinkProgress({ received: 1, total: 3, duration: 90 })
  assert.equal(selectSourceSpan(get()), 90)
  setSource(video({ duration: 20 }))
  assert.equal(selectSourceSpan(get()), 20)
})

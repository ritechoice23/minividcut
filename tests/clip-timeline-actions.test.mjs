import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const { clipDocument, emptyDocument } = await import('../src/clips/document-store.ts')
const { initialUi, setClipActions, setClipPreview, timelinePanned, ui } = await import('../src/clips/ui-store.ts')
const { session } = await import('../src/clips/session-store.ts')
const { playingMoment } = await import('../src/clips/speech-store.ts')
const { playbackClock } = await import('../src/editor-store.ts')
const { revealTimelineTime, selectClip, timeInView, zoomTimelineTo } = await import('../src/clips/timeline-actions.ts')

beforeEach(() => {
  clipDocument.setState({ ...emptyDocument(), keptRanges: [{ start: 0, end: 100 }], past: [], future: [] }, true)
  ui.setState(initialUi(), true)
  session.setState({ ...session.getState(), source: { path: 'talk.mp4', name: 'talk.mp4', duration: 100 }, loading: false })
  timelinePanned.current = false
  playbackClock.set(0)
})
const view = () => ({ zoom: ui.getState().timelineZoom, start: ui.getState().timelineStart })

test('zooming keeps the playhead on screen', () => {
  playbackClock.set(80)
  zoomTimelineTo(4)
  const { zoom, start } = view()
  assert.equal(zoom, 4)
  assert.ok(start <= 80 && 80 <= start + 25, `80 s should show in ${start}–${start + 25}`)
  assert.ok(timeInView(80))
  assert.equal(timeInView(10), false)
})

test('zoom stays between 1× and the most the timeline allows', () => {
  zoomTimelineTo(0.2)
  assert.equal(view().zoom, 1)
  zoomTimelineTo(1e9)
  assert.ok(view().zoom > 1 && view().zoom < 1e9)
})

test('revealing a time scrolls to it only when it is off screen, and follows the playhead again', () => {
  zoomTimelineTo(4)
  timelinePanned.current = true
  const before = view().start
  revealTimelineTime(before + 1)
  assert.equal(view().start, before)
  assert.equal(timelinePanned.current, false)
  revealTimelineTime(90)
  assert.ok(timeInView(90))
})

test('selecting a clip makes its range the In and Out and closes what was open', () => {
  setClipPreview({ id: 9, remaining: [] })
  setClipActions(3)
  playingMoment.current = { start: 1, end: 2 }
  clipDocument.setState({ reviewIndex: 2 })
  selectClip({ id: 4, start: 30, end: 45 })
  const state = clipDocument.getState()
  assert.deepEqual(state.range, { start: 30, end: 45 })
  assert.equal(state.selectedId, 4)
  assert.equal(state.reviewIndex, null)
  assert.equal(ui.getState().clipPreview, null)
  assert.equal(ui.getState().clipActions, null)
  assert.equal(playingMoment.current, null)
  assert.equal(playbackClock.get(), 30)
})

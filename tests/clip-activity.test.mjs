import assert from 'node:assert/strict'
import test from 'node:test'
import { clipsActivity, clipsStatusLine, exportResultText } from '../src/clips/activity.ts'

const idle = {
  export: null, uploads: null, loading: false, link: null, preparingPreview: false, captions: null,
  listening: null, titles: null, speaker: null, find: null,
}
const noop = () => {}

test('nothing running lists no jobs', () => {
  assert.deepEqual(clipsActivity(idle), [])
})

test('jobs are listed export first, then in a fixed order', () => {
  const jobs = clipsActivity({
    ...idle,
    find: { message: '', progress: null, cancel: noop, canceling: false },
    titles: 'Naming clips…',
    loading: true,
    export: { cancel: noop, canceling: false, preparingArtwork: false, percent: 40 },
  })
  assert.deepEqual(jobs.map(job => job.id), ['export', 'import', 'titles', 'split'])
  assert.equal(jobs[0].detail, 'Exporting clips…')
  assert.equal(jobs[0].percent, 40)
  assert.equal(jobs[3].detail, 'Preparing Find Clips…')
})

test('an export preparing artwork shows no percent, and canceling says so', () => {
  const artwork = clipsActivity({ ...idle, export: { cancel: noop, canceling: false, preparingArtwork: true, percent: 12 } })[0]
  assert.equal(artwork.detail, 'Preparing artwork…')
  assert.equal(artwork.percent, undefined)
  const canceling = clipsActivity({ ...idle, export: { cancel: noop, canceling: true, preparingArtwork: true, percent: 12 } })[0]
  assert.equal(canceling.detail, 'Canceling export…')
  assert.equal(canceling.canceling, true)
})

test('uploads count the part of each file already sent', () => {
  const batch = { units: [{ state: { status: 'uploading', fraction: 0.5 } }, { state: { status: 'published' } }] }
  const [job] = clipsActivity({ ...idle, uploads: { counts: { published: 1, total: 4, uploading: 1 }, batch, cancel: noop } })
  assert.equal(job.detail, '1 of 4 uploaded')
  assert.equal(job.percent, 38)
  const waiting = clipsActivity({ ...idle, uploads: { counts: { published: 0, total: 0, uploading: 0 }, batch: null, cancel: noop } })[0]
  assert.equal(waiting.detail, 'Waiting for clips…')
  assert.equal(waiting.percent, undefined)
})

test('caption jobs name the clip in a batch and report their fraction', () => {
  const [job] = clipsActivity({ ...idle, captions: { progress: { stage: 'transcribing', fraction: 0.25, index: 1, total: 3 }, cancel: noop } })
  assert.equal(job.detail, 'Listening to the clip… Clip 2 of 3.')
  assert.equal(job.percent, 25)
  const single = clipsActivity({ ...idle, captions: { progress: { stage: 'loading', index: 0, total: 1 }, cancel: noop } })[0]
  assert.equal(single.detail, 'Loading the caption model…')
  assert.equal(single.percent, undefined)
  const canceling = clipsActivity({ ...idle, captions: { progress: { stage: 'canceling' }, cancel: noop } })[0]
  assert.equal(canceling.canceling, true)
})

test('speaker search says what it is doing from its percent', () => {
  const reading = clipsActivity({ ...idle, speaker: { percent: 0, canceling: false, cancel: noop } })[0]
  assert.equal(reading.detail, 'Reading video frames…')
  assert.equal(reading.percent, undefined)
  const faces = clipsActivity({ ...idle, speaker: { percent: 30, canceling: false, cancel: noop } })[0]
  assert.equal(faces.detail, 'Checking faces…')
  assert.equal(faces.percent, 30)
})

test('the export result counts saved, failed and canceled clips', () => {
  assert.equal(exportResultText(null), null)
  assert.equal(exportResultText({ saved: 0, failed: 0, canceled: 3, total: 3 }), 'Export canceled.')
  assert.equal(exportResultText({ saved: 2, failed: 1, canceled: 0, total: 3 }), 'Saved 2 of 3 clips · 1 failed')
  assert.equal(exportResultText({ saved: 1, failed: 0, canceled: 1, total: 2 }), 'Saved 1 of 2 clips · 1 canceled')
})

test('the status line prefers the last edit, then the first job, then the export result, then the hint', () => {
  const jobs = clipsActivity({ ...idle, listening: { fraction: 0.42, cancel: noop, canceling: false } })
  assert.equal(clipsStatusLine('Undone.', jobs, 'Saved 1 of 1 clips', 'hint'), 'Undone.')
  assert.equal(clipsStatusLine('', jobs, 'Saved 1 of 1 clips', 'hint'), 'Listening to the video… 42%')
  assert.equal(clipsStatusLine('', [], 'Saved 1 of 1 clips', 'hint'), 'Saved 1 of 1 clips')
  assert.equal(clipsStatusLine('', [], null, 'hint'), 'hint')
  const canceling = clipsActivity({ ...idle, listening: { fraction: 0.42, cancel: noop, canceling: true } })
  assert.equal(clipsStatusLine('', canceling, null, 'hint'), 'Canceling…')
})

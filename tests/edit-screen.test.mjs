import assert from 'node:assert/strict'
import test from 'node:test'
import { addMedia, newEdit, placeMedia } from '../src/edit-doc.ts'
import { describeScreen } from '../src/agent-tools/screen.ts'
import { createWorker } from '../src/agent-tools/worker.ts'
import { parsePreferences } from '../src/preferences.ts'
import { applyFix, namesIn, nameFixes } from '../src/dictation-names.ts'

const words = text => text.split(' ').map((word, at) => ({ text: word, start: at, end: at + 0.8 }))
const cue = text => ({ start: 0, end: 8, text, words: words(text) })
function edit() {
  const made = addMedia(newEdit({ id: 'e', name: 'E', now: 1 }), { kind: 'video', path: 'C:/Daramola_interview.mp4', name: 'Daramola_interview.mp4', duration: 30, width: 1920, height: 1080, transcript: [cue('today we went to Badagry with Oluwaseun again')] })
  return placeMedia(made.doc, made.id, { track: 't1', start: 0 }).doc
}
const still = doc => ({ doc, time: 2, playing: false, selection: [], library: undefined, inspector: undefined, pane: 'timeline', zoom: 1, message: '', cannotExport: '', transcribing: {}, missing: [], canUndo: false, canRedo: false, preview: false, arriving: false, before: false, proposal: false, locks: 0 })

test('the window is told in words, with the reason for whatever is blocked', async () => {
  const doc = edit()
  const quiet = describeScreen(still(doc))
  for (const line of [/Left panel: the AI chat/, /nothing is selected/, /Export can be used/, /Undo is not possible/, /Greyed out until: Select a text\./]) assert.match(quiet, line)

  const media = describeScreen({ ...still(doc), library: 'Media', preview: true, cannotExport: 'Keep or discard the preview first.' })
  assert.match(media, /Left panel: Media\. It does not react now: A preview is open\. Keep or discard it/)
  assert.match(media, /Export is greyed out: Keep or discard/)
  assert.match(describeScreen({ ...still(doc), library: 'Text', locks: 1 }), /Something is locked in the AI panel/)
  assert.match(describeScreen({ ...still(doc), library: 'Text', preview: true }), /Left panel: Text\.\n/)
  assert.match(describeScreen({ ...still(doc), before: true, preview: true }), /timeline.*It cannot be changed now: You are looking at the edit from before/)

  const locked = { ...doc, tracks: doc.tracks.map(track => ({ ...track, locked: true })) }
  const item = describeScreen({ ...still(locked), selection: ['i1'], message: 'Track is locked', transcribing: { m1: 0.4 }, missing: ['m1'] })
  for (const line of [/settings of i1 \(clip\)/, /It cannot be changed: Track “.*” is locked/, /Locked: track 1/, /Message showing: “Track is locked”/, /Daramola_interview\.mp4 40%/, /cannot be found: Daramola/]) assert.match(item, line)

  const worker = createWorker({ base: () => doc, time: 0, selection: [], pins: [], planning: true, helpers: { sound: async () => undefined, show: () => true, stopped: () => false, remember() {}, screen: () => 'Left panel: Media.' } })
  assert.equal((await worker.run('read-screen', {})).text, 'Left panel: Media.')
})

test('names from the edit are offered where something alike was heard, and nowhere else', () => {
  const names = namesIn(edit())
  assert.deepEqual(names, ['Daramola interview', 'Badagry', 'Oluwaseun'])
  const fixed = text => nameFixes(text, names).reduce((now, fix) => applyFix(now, fix), text)
  assert.equal(fixed('Cut the part about Badagri'), 'Cut the part about Badagry')
  assert.equal(fixed('Zoom in when Oluwa Shun smiles'), 'Zoom in when Oluwaseun smiles')
  assert.equal(fixed('Put the dharamola interview first'), 'Put the Daramola interview first')
  for (const clear of ['Cut the part about Badagry', 'Make the captions bigger and add some music', 'Lower the music under the interview', 'Trim the start and speed up the end', 'Badly cut parts have to go']) assert.deepEqual(nameFixes(clear, names), [], clear)
})

test('a picture of the window is only offered, and only taken, when the person allowed it', async () => {
  const base = { sound: async () => undefined, show: () => true, stopped: () => false, remember() {} }
  const worker = helpers => createWorker({ base: () => edit(), time: 0, selection: [], pins: [], helpers: { ...base, ...helpers } })
  const off = worker({})
  assert.ok(!off.tools.some(tool => tool.name === 'look-at-window'))
  assert.ok((await off.run('look-at-window', {})).error)
  const on = worker({ window: async () => 'data:image/jpeg;base64,AA' })
  assert.ok(on.tools.some(tool => tool.name === 'look-at-window'))
  assert.deepEqual((await on.run('look-at-window', {})).images, ['data:image/jpeg;base64,AA'])
  assert.equal(parsePreferences('{}').aiWindow, false)
})

// Runs the app in a plain browser with a faked desktop backend: `npm run dev`, then open /smoke/.
// Every backend call is kept in `window.smoke.calls`, so two builds can be compared.
// Not part of the build: Vite only builds the root index.html.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { addMedia, editFileId, newEdit, placeMedia } from '../src/edit-doc'
import { runSmoke } from './run'


const source = { path: 'C:/smoke/talk.mp4', name: 'talk.mp4', duration: 60, width: 1920, height: 1080, bytes: 1_000_000 }
const track = { id: 'smoke-track', path: 'C:/smoke/theme.mp3', name: 'theme.mp3' }
const intro = 'C:/smoke/intro.mp4'
const projectId = '00000000-0000-4000-8000-000000000001'

/** A silent WAV. A video element plays and seeks it, so no media file is needed. */
function silence(seconds: number) {
  const rate = 8000
  const data = new Uint8Array(44 + seconds * rate).fill(128)
  const view = new DataView(data.buffer)
  const text = (at: number, value: string) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, data.length - 8, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true)
  text(36, 'data'); view.setUint32(40, seconds * rate, true)
  return URL.createObjectURL(new Blob([data], { type: 'audio/wav' }))
}

const calls: { command: string; args: unknown }[] = []
const unhandled = new Set<string>()
// Set `window.smoke.accept = true` to answer Yes to every confirmation; by default they are declined.
// Set `window.smoke.exportDelay` to a number of milliseconds to keep an export running that long,
// and `window.smoke.speechDelay` to do the same for each transcription.
// `await window.smoke.run()` goes through the main Clips flows and reports each check (see run.ts).
const smoke = { calls, unhandled, accept: false, exportDelay: 0, speechDelay: 0, run: runSmoke }
Object.assign(window, { isTauri: true, smoke })

/** A pretend assistant that writes its answer piece by piece, as the real one does. */
async function pretendEditor({ request, events }: any) {
  const answer = JSON.stringify({ reply: 'I gave it a black and white look, a title and cleaner sound.', ops: [
    { op: 'action', id: 'set-filter', args: [{ name: 'name', value: 'Noir' }], reason: 'Matches the mood' },
    { op: 'action', id: 'add-text', args: [{ name: 'text', value: 'Hello' }, { name: 'at', value: '1' }], reason: 'Opens the video' },
    { op: 'action', id: 'set-enhance', args: [{ name: 'on', value: 'true' }], reason: 'Less room noise' },
  ] })
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  events.onmessage({ kind: 'thinking' })
  await pause(1500)
  for (const text of ['The clip opens with a false start, so I am looking for where the sentence begins again.', '\n\n', 'The pauses are long. I will shorten them and give the opening a title.']) { events.onmessage({ kind: 'thought', text }); await pause(1500) }
  events.onmessage({ kind: 'restart' })
  for (let at = 0; at < answer.length; at += 12) { events.onmessage({ kind: 'text', text: answer.slice(at, at + 12) }); await pause(60) }
  return request ? answer : ''
}

let speech = false
const said = ['Hello and welcome back.', 'Um, let me start that again.', 'Today I want to show you one thing.', 'It saves me an hour every week.', 'Thanks for watching.']
const added = addMedia(newEdit({ id: 'smoke-edit', name: 'Smoke edit', now: Date.now() }), {
  kind: 'video', path: source.path, name: source.name, duration: source.duration, width: source.width, height: source.height,
  transcript: said.map((text, at) => ({ start: at * 10 + 1, end: at * 10 + 8, text })),
})
const edit = placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
/** What the app has saved, so an edit made here can be opened again. */
const saved = new Map([[editFileId(edit.id), JSON.stringify(edit)]])

const answers: Record<string, (args: any) => unknown> = {
  open_video: () => source,
  project_save: ({ id, json }) => { saved.set(id, json); return null },
  project_load: ({ id }) => saved.get(id) ?? null,
  edit_ids: () => ['smoke-edit'],
  audio_peaks: () => [],
  thumbnails: () => [],
  clip_thumbnails: () => [],
  local_imported_tracks: () => [],
  local_kaino_tracks: () => [],
  import_music: () => track,
  open_music: () => track.path,
  transcript_cache_bytes: () => 0,
  local_models: () => [],
  run_edit_agent: pretendEditor,
  detect_agents: () => [{ id: 'claude', installed: true, version: '1.0.0' }],
  agent_signin_state: () => 'in',
  caption_model: () => ({ installed: speech, bytes: 739_508_576 }),
  download_speech_model: async ({ progress }) => {
    for (let at = 0; at <= 10; at++) { progress.onmessage({ stage: 'downloading', fraction: at / 10 }); await new Promise(resolve => setTimeout(resolve, 100)) }
    speech = true
  },
  // Speech for a range, in seconds from its start; the on-device model picks the first excerpt it is shown.
  generate_captions: async ({ request }) => {
    if (smoke.speechDelay > 0) await new Promise(resolve => setTimeout(resolve, smoke.speechDelay))
    return said.map((text, at) => ({ start: at * 10 + 1, end: at * 10 + 8, text }))
      .filter(cue => cue.end > request.range.start && cue.start < request.range.end)
      .map(cue => ({ ...cue, start: Math.max(0, cue.start - request.range.start), end: Math.min(request.range.end, cue.end) - request.range.start }))
  },
  select_moment: () => ({ index: 0, confident: true, strength: 1 }),
  // The assistant picks the third and fourth lines of the transcript as clips (cue numbers in its prompt).
  run_agent_search: ({ task }) => task === 'clips'
    ? JSON.stringify({ clips: [{ start: 2, end: 2, score: 9, reason: 'Names the one thing' }, { start: 3, end: 3, score: 8, reason: 'A clear benefit' }] })
    : task === 'titles' ? JSON.stringify({ titles: [{ title: 'One Thing That Saves An Hour', description: 'A quick tip.' }] }) : null,
  'plugin:dialog|message': ({ buttons }) => smoke.accept ? buttons?.OkCancelCustom?.[0] ?? buttons?.OkCustom ?? (buttons === 'YesNo' ? 'Yes' : 'Ok') : null,
  dictate: () => 'make it black and white',
  agent_models: () => [{ id: 'smoke-model', name: 'Smoke model', efforts: ['low', 'high'] }],
  // No accounts connected, as on a fresh install.
  youtube_status: () => ({ configured: true, channels: [] }),
  tiktok_status: () => ({ configured: true, accounts: [] }),
  meta_status: () => ({ configured: true, accounts: [] }),
  // Every clip in the batch is saved, as the real command answers once it finishes.
  export_clips: async ({ clips }) => {
    if (smoke.exportDelay > 0) await new Promise(resolve => setTimeout(resolve, smoke.exportDelay))
    return clips.map((_: unknown, index: number) =>
      ({ status: 'saved', bytes: 1_000_000, encoder: 'libx264', path: `C:/smoke/out/clip-${index + 1}.mp4` }))
  },
  open_export_folder: () => null,
  // Opening a clip in Edits makes a short video of just that clip.
  clip_to_edit: ({ parts }) => ({ ...source, path: 'C:/smoke/clip.mp4', name: 'clip.mp4',
    duration: parts.reduce((sum: number, part: { start: number; end: number }) => sum + part.end - part.start, 0) }),
  probe_media: ({ path }) => ({ ...source, path }),
  discard_caption_overlays: () => null,
  'plugin:dialog|open': args => (JSON.stringify(args).includes('mp3') ? track.path : intro),
}

mockWindows('main')
mockIPC((command, args) => {
  calls.push({ command, args })
  if (command in answers) return answers[command](args)
  unhandled.add(command)
  return null
}, { shouldMockEvents: true })

const internals = (window as any).__TAURI_INTERNALS__
internals.metadata.currentWebview = { label: 'main', windowLabel: 'main' }
const media = silence(source.duration)
internals.convertFileSrc = () => media

// Never clear or overwrite real drafts and preferences on the dev server's origin.
const data = new Map<string, string>()
Object.defineProperty(window, 'localStorage', { value: {
  get length() { return data.size },
  key: (index: number) => [...data.keys()][index] ?? null,
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => data.set(key, String(value)),
  removeItem: (key: string) => data.delete(key),
  clear: () => data.clear(),
} })
localStorage.setItem('minividcut.draft', JSON.stringify({
  version: 2, projectId, source, range: { start: 0, end: 20 }, sections: [],
  clips: [{ id: 1, start: 2, end: 12, title: 'First clip' }],
  format: 'portrait', quality: 'high', framing: 'fill',
  positions: { landscape: { x: .5, y: .5 }, portrait: { x: .5, y: .5 } },
  captions: {}, captionStyle: null,
}))

localStorage.setItem('minividcut.preferences', JSON.stringify({ aiProvider: 'claude', aiConsent: { claude: true } }))

await import('../src/main.tsx')

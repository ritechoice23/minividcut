// Runs the app in a plain browser with a faked desktop backend: `npm run dev`, then open /smoke/.
// Every backend call is kept in `window.smoke.calls`, so two builds can be compared.
// Not part of the build: Vite only builds the root index.html.
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'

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
Object.assign(window, { isTauri: true, smoke: { calls, unhandled } })

const answers: Record<string, (args: any) => unknown> = {
  open_video: () => source,
  project_save: () => null,
  project_load: () => null,
  edit_ids: () => [],
  audio_peaks: () => [],
  thumbnails: () => [],
  clip_thumbnails: () => [],
  local_imported_tracks: () => [],
  local_kaino_tracks: () => [],
  import_music: () => track,
  open_music: () => track.path,
  transcript_cache_bytes: () => 0,
  local_models: () => [],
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

await import('../src/main.tsx')

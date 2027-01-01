// Runs the app in a plain browser with a faked desktop backend: `npm run dev`, then open /smoke/.
// Every backend call is kept in `window.smoke.calls`, so two builds can be compared.
// Not part of the build: Vite only builds the root index.html.
import brandLogo from '../src-tauri/brand/minividcut-logo.png'
import brandBackdrop from '../src-tauri/brand/minividcut-backdrop.png'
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
// `window.smoke.voice` picks how the pretend microphone behaves.
// `await window.smoke.run()` goes through the main Clips flows and reports each check (see run.ts).
const smoke = { calls, unhandled, accept: false, exportDelay: 0, speechDelay: 0, breakSettings: false, voice: 'fine' as 'fine' | 'muted' | 'unplugged' | 'missing' | 'failing', run: runSmoke }
let hearing: ReturnType<typeof setInterval> | undefined
Object.assign(window, { isTauri: true, smoke })

/** Answers to the pretend assistant's tool calls, as the editor gives them. */
const waiting = new Map<number, (answer: any) => void>()
let lastCall = 0
/** A pretend assistant that works with the editor's tools, as the real one does: a plan first when asked for one, then steps. */
async function pretendEditor({ request, events }: any) {
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const use = async (name: string, args: unknown) => {
    const call = ++lastCall
    const answered = new Promise(resolve => waiting.set(call, resolve))
    events.onmessage({ kind: 'tool', call, name, args })
    await answered
    await pause(400)
  }
  const say = (text: string) => { events.onmessage({ kind: 'restart' }); events.onmessage({ kind: 'text', text }); return text }
  events.onmessage({ kind: 'thinking' })
  await pause(800)
  events.onmessage({ kind: 'thought', text: 'The clip opens with a false start, so I am looking for where the sentence begins again.' })
  await pause(800)
  events.onmessage({ kind: 'text', text: 'I will read what is said first, then shorten what drags.' })
  await use('read-words', {})
  if (request.turn.includes('second look at this edit')) return say('0:12 the title comes too late.')
  if (request.turn.includes('did not make this edit watched it')) {
    await use('add-text', { text: 'Sooner', at: 0, length: 2, reason: 'The second look asked for it' })
    return say('The video is ready, and the title now comes sooner.')
  }
  if (request.turn.includes('Do not change anything yet')) return say('My plan:\n1. Take out the long pauses.\n2. Add a short title.\nSay “go”, or tell me what to change.')
  if (request.turn.includes('closing sequence')) {
    await use('about-minividcut', {})
    await use('add-end-card', { reason: 'Closes the video' })
    await use('find-music', { words: 'calm piano' })
    await use('add-music', { track: 'smoke-music', reason: 'Asked for' })
    if (request.turn.includes('export')) await use('export-video', {})
    return say('The video now closes with the MiniVidCut logo and its address.')
  }
  if (request.turn.includes('save-video')) {
    for (const [at, name] of ['The one thing', 'An hour saved'].entries()) {
      await use('delete-range', { start: 0, end: 10 + at * 10, reason: 'Only the part this video is about' })
      await use('save-video', { name, reason: 'This one is ready' })
    }
    return say('Two videos are ready. Post “The one thing” first.')
  }
  await use('cut-quiet', { reason: 'Nobody speaks there' })
  await use('set-filter', { name: 'Noir', item: 'i1', reason: 'Matches the mood' })
  await use('add-text', { text: 'Hello', at: 1, length: 2, reason: 'Opens the video' })
  await use('check-edit', {})
  return say('I shortened the pauses and gave it a black and white look and a title.')
}

let speech = false
const said = ['Hello and welcome back.', 'Um, let me start that again.', 'Today I want to show you one thing.', 'It saves me an hour every week.', 'Thanks for watching.']
const added = addMedia(newEdit({ id: 'smoke-edit', name: 'Smoke edit', now: Date.now() }), {
  kind: 'video', path: source.path, name: source.name, duration: source.duration, width: source.width, height: source.height,
  // `?long` gives it as many caption lines as a long recording has.
  transcript: location.search.includes('long')
    ? Array.from({ length: 842 }, (_, at) => ({ start: at * .07, end: at * .07 + .07, text: `${said[at % said.length]} (${at + 1})` }))
    : said.map((text, at) => ({ start: at * 10 + 1, end: at * 10 + 8, text })),
})
const placed = placeMedia(added.doc, added.id, { track: 't1', start: 0 }).doc
/** With `?files` in the address the edit holds files of every kind and shape, to look at the Media panel. */
const drawn = (width: number, height: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#3d6b8f"/><circle cx="50%" cy="40%" r="${Math.min(width, height) / 4}" fill="#f2c14e"/></svg>`)}`
const extra = [
  { kind: 'image' as const, path: drawn(1080, 1920), name: 'A tall picture with a really long name that will not fit on one line.png', width: 1080, height: 1920, duration: 4 },
  { kind: 'image' as const, path: drawn(2400, 600), name: 'banner.png', width: 2400, height: 600, duration: 4 },
  { kind: 'audio' as const, path: 'C:/Music/calm.mp3', name: 'Calm piano.mp3', width: 0, height: 0, duration: 184 },
  { kind: 'video' as const, path: 'C:/gone.mov', name: 'IMG_2041.mov', width: 1920, height: 1080, duration: 4210 },
  { kind: 'audio' as const, path: 'C:/Music/voice.wav', name: 'voice-over-final-final-2.wav', width: 0, height: 0, duration: 31 },
]
const edit = new URLSearchParams(location.search).has('files')
  ? extra.reduce((doc, file) => addMedia(doc, { ...file, transcript: [] })?.doc ?? doc, placed) : placed
/** What the app has saved, so an edit made here can be opened again. */
const saved = new Map([[editFileId(edit.id), JSON.stringify(edit)]])

/** Search by picture. `?search` stands for a computer that has a model already. */
const search = { here: new Set(location.search.includes('search') ? ['siglip2'] : []), chosen: 'siglip2', known: new Set<string>(), stop: false }
const searchModel = (id: string, name: string, detail: string, bytes: number) => ({ id, name, detail, licence: 'Apache-2.0', bytes, installed: search.here.has(id) })

/** The folder of the person's own edit styles. */
const styles = new Map<string, string>()
const answers: Record<string, (args: any) => unknown> = {
  search_models: () => ({ supported: true, inUse: search.here.has(search.chosen) ? search.chosen : [...search.here][0] ?? null, models: [
    searchModel('siglip2', 'SigLIP 2', 'Search in many languages', 412_354_647), searchModel('siglip', 'SigLIP', 'Half the download, best in English', 213_373_093)] }),
  search_model_install: async ({ id, progress }) => {
    search.stop = false
    for (let at = 0; at <= 100; at += 5) { if (search.stop) throw 'Download canceled.'; progress.onmessage(`Downloading the model… ${at}%`); await new Promise(resolve => setTimeout(resolve, 40)) }
    search.here.add(id); search.chosen = id
  },
  search_model_cancel: () => { search.stop = true; return null },
  search_model_choose: ({ id }) => { search.chosen = id; search.known.clear(); return null },
  search_model_remove: ({ id }) => { search.here.delete(id); return null },
  picture_ready: ({ paths }) => paths.map((path: string) => search.known.has(path)),
  picture_prepare: async ({ path, progress }) => { for (let at = 0; at < 5; at++) { progress.onmessage(at / 5); await new Promise(resolve => setTimeout(resolve, 80)) } search.known.add(path); return null },
  picture_prepare_cancel: () => null,
  picture_find: ({ paths, most }) => paths.flatMap((_: string, file: number) => [{ file, from: 2, to: 6, at: 4, score: .3 }, { file, from: 40, to: 43, at: 41, score: .28 }]).slice(0, most),
  picture_match: () => [{ line: 2, file: 0, from: 0, to: 0, at: 0, score: .1 }],
  picture_index_bytes: () => search.known.size * 200_000,
  picture_index_clear: () => { search.known.clear(); return null },
  open_video: () => source,
  // `?refuse` stands for a feedback service that cannot be reached.
  problem_log: () => 'MiniVidCut 0.0.0 on pretend (none)\n\nPretend problem',
  send_feedback: () => { if (location.search.includes('refuse')) throw 'Could not reach the feedback service. Check your connection and try again.'; return 12 },
  project_save: ({ id, json }) => { saved.set(id, json); return null },
  project_load: ({ id }) => saved.get(id) ?? null,
  edit_ids: () => ['smoke-edit'],
  styles_list: () => [...styles].reverse().map(([id, json]) => ({ id, json, folder: `C:/smoke/styles/${id}` })),
  style_save: ({ id, json }) => { styles.delete(id); styles.set(id, json); return { id, json, folder: `C:/smoke/styles/${id}` } },
  style_delete: ({ id }) => { styles.delete(id); return null },
  style_add_file: ({ id, path }) => ({ name: path.split('/').pop(), path: `C:/smoke/styles/${id}/files/${path.split('/').pop()}` }),
  audio_peaks: () => [],
  // One loudness byte every 20 ms: loud while a line is spoken, quiet between.
  sound_steps: () => Uint8Array.from({ length: source.duration * 50 }, (_, step) => { const at = step / 50 % 10; return at > 1 && at < 8 ? 200 : 2 }).buffer,
  // Speech all the way: a clear pitch that never holds a note.
  sound_notes: ({ seconds }) => Uint8Array.from({ length: Math.ceil(seconds) * 3 }, (_, at) => at % 3 ? 0 : 200).buffer,
  // A picture per moment with its time on it, a little late like the real ones.
  thumbnails: async (args: { times?: number[] }) => {
    // `?blind` stands for a computer where frames cannot be read, until the address changes.
    if (location.search.includes('blind')) throw 'MiniVidCut could not find its bundled ffmpeg. Reinstall MiniVidCut and try again.'
    await new Promise(done => setTimeout(done, 150))
    return (args?.times ?? []).map(time => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="hsl(${Math.round(time * 6) % 360} 45% 38%)"/><text x="80" y="55" fill="#fff" font-size="28" text-anchor="middle" font-family="Arial">${time.toFixed(1)}</text></svg>`)}`)
  },
  clip_thumbnails: () => [],
  local_imported_tracks: () => [],
  local_kaino_tracks: () => [],
  import_music: () => track,
  open_music: () => track.path,
  transcript_cache_bytes: () => 0,
  // A model the app cannot draw stands for any fault in a screen.
  local_models: () => smoke.breakSettings ? [null] : [],
  run_edit_agent: pretendEditor,
  answer_edit_tool: ({ call, answer }) => { waiting.get(call)?.(answer); waiting.delete(call); return null },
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
  dictation_start: ({ microphone, events }) => {
    clearInterval(hearing)
    if (smoke.voice === 'missing') { events.onmessage({ event: 'ended', message: 'No microphone found. Connect one and try again.', kept: false }); return null }
    const muted = smoke.voice === 'muted' && !microphone
    let seconds = 0
    hearing = setInterval(() => {
      seconds += .1
      events.onmessage({ event: 'sound', seconds, level: muted ? 0 : .1 + Math.abs(Math.sin(seconds * 4)) * .3 })
      if (muted && Math.abs(seconds - 1.5) < .05) events.onmessage({ event: 'silent', name: 'Webcam', others: ['USB headset'] })
      if (smoke.voice === 'unplugged' && seconds > 1.5) { clearInterval(hearing); events.onmessage({ event: 'ended', message: 'This microphone was disconnected.', kept: true }) }
    }, 100)
    return null
  },
  dictation_finish: async ({ progress }) => {
    clearInterval(hearing)
    progress.onmessage('listening')
    await new Promise(resolve => setTimeout(resolve, 600))
    if (smoke.voice === 'failing') { smoke.voice = 'fine'; throw 'Could not transcribe the audio: out of memory' }
    return { words: 'make it black and white', silent: false }
  },
  dictation_cancel: () => { clearInterval(hearing); return null },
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
  probe_media: ({ path }) => path === brandLogo || path === brandBackdrop ? { kind: 'image', path, name: path.split('/').pop(), duration: 1, width: 1024, height: 1024, bytes: 1000 }
    : path.endsWith('.mp3') ? { kind: 'audio', path, name: path.split('/').pop(), duration: 20, width: 0, height: 0, bytes: 1000 } : ({ ...source, kind: 'video', path, name: path.split('/').pop() }),
  brand_files: () => ({ logo: brandLogo, backdrop: brandBackdrop }),
  search_kaino: () => ({ tracks: [{ id: 'smoke-music', title: 'Calm piano' }], nextPage: null }),
  download_kaino: ({ id }) => ({ id, title: 'Calm piano' }),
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

if (new URLSearchParams(location.search).has('record')) Object.assign(answers, (await import('./record')).recording)

const internals = (window as any).__TAURI_INTERNALS__
internals.metadata.currentWebview = { label: 'main', windowLabel: 'main' }
const media = silence(source.duration)
internals.convertFileSrc = (path: string) => path.startsWith('data:') || path === brandLogo || path.startsWith('C:/gone') ? path : media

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
  transcript: [{ range: { start: 0, end: source.duration }, cues: said.map((text, at) => ({ start: at * 10 + 1, end: at * 10 + 8, text })) }],
}))

// `?uploads`: three uploads were left over when the app closed. The first two tries at one find no connection.
if (new URLSearchParams(location.search).has('uploads')) {
  const unit = (file: number, state: object) => ({ title: `Upload ${file + 1}`, description: '', publishAt: null, file, destination: 'youtube', channelId: 'UCsmoke', path: `C:/smoke/out/${file}.mp4`, state })
  localStorage.setItem('minividcut.publish-batch', JSON.stringify({
    targets: [{ destination: 'youtube', channelId: 'UCsmoke' }], privacy: 'private', madeForKids: false, staged: false, active: [], pauses: {}, exportDone: true, owners: [0, 1, 2], clipIds: [1, 2, 3],
    units: [unit(0, { status: 'failed', error: 'Nope', reconnect: false }), unit(1, { status: 'uploading', fraction: .5 }), unit(2, { status: 'waiting' })],
  }))
  let drops = 2
  Object.assign(answers, {
    youtube_status: () => ({ configured: true, channels: [{ id: 'UCsmoke', title: 'Smoke channel', handle: null, avatar: null }] }),
    youtube_files_exist: ({ paths }: { paths: string[] }) => paths.map(() => true),
    youtube_upload: ({ path }: { path: string }) => {
      if (path.endsWith('1.mp4') && drops-- > 0) throw 'offline'
      return { videoId: `v${path.slice(-5, -4)}`, url: 'https://youtu.be/v' }
    },
  })
}

localStorage.setItem('minividcut.preferences', JSON.stringify({ aiProvider: 'claude', aiConsent: { claude: true } }))

// With `?keep` in the address, what the app saved is still there after a reload, as on a real computer.
if (new URLSearchParams(location.search).has('keep')) {
  const kept = JSON.parse(sessionStorage.getItem('smoke') ?? 'null')
  if (kept) { data.clear(); for (const [key, value] of kept.data) data.set(key, value); for (const [id, json] of kept.saved) saved.set(id, json) }
  addEventListener('unload', () => sessionStorage.setItem('smoke', JSON.stringify({ data: [...data], saved: [...saved] })))
}

await import('../src/main.tsx')

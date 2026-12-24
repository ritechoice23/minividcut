import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { LoaderCircle, Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { dictationText, loudness, rememberedMicrophone, rememberMicrophone, WRITING_TEXT, type Heard, type Writing } from './dictation'

type State =
  | { at: 'idle'; note?: string; again?: boolean }
  | { at: 'offer'; bytes: number }
  | { at: 'loading'; fraction: number }
  | { at: 'opening'; waiting?: boolean }
  | { at: 'listening'; seconds: number; level: number; silent?: { name: string; others: string[] } }
  | { at: 'writing'; stage?: Writing }

const reason = (error: unknown) => typeof error === 'string' && error ? error : 'Something went wrong with the microphone. Try again.'

/**
 * Speaking a request instead of typing it. The app listens itself (src-tauri/src/recording/ear.rs) and
 * finds the words on this computer. They land in the box for the person to check before sending.
 */
export function useDictation({ insert, onStart }: { insert: (words: string) => void; onStart: () => void }): { button: ReactElement; notice: ReactElement | null } {
  const [state, set] = useState<State>({ at: 'idle' })
  /** Each press is a new turn, and whatever an earlier one still has to say is ignored. */
  const turn = useRef(0)
  const microphone = useRef<string | undefined>(undefined)
  const say = useRef(insert)
  say.current = insert

  const cancel = () => {
    turn.current += 1
    void invoke('dictation_cancel').catch(() => {})
    set({ at: 'idle' })
  }
  const latest = useRef(state)
  latest.current = state
  useEffect(() => () => {
    const { at } = latest.current
    turn.current += 1
    if (at === 'loading') void invoke('cancel_captions').catch(() => {})
    else if (at !== 'offer' && isTauri()) void invoke('dictation_cancel').catch(() => {})
  }, [])

  /** `ended` is why it stopped, when that was not the person's doing. */
  const write = async (ended?: string) => {
    const mine = ++turn.current
    set({ at: 'writing' })
    const progress = new Channel<Writing>()
    progress.onmessage = stage => { if (turn.current === mine) set({ at: 'writing', stage }) }
    try {
      const { words, silent } = await invoke<{ words: string; silent: boolean }>('dictation_finish', { progress })
      if (turn.current !== mine) return
      if (words) {
        rememberMicrophone(microphone.current)
        say.current(words)
      }
      set({ at: 'idle', note: dictationText({ words, silent, ended }) })
    } catch (error) { if (turn.current === mine) set({ at: 'idle', note: reason(error), again: true }) }
  }
  const listen = async (name = rememberedMicrophone()) => {
    const mine = ++turn.current
    microphone.current = name
    set({ at: 'opening' })
    try {
      const model = await invoke<{ installed: boolean; bytes: number }>('caption_model')
      if (turn.current !== mine) return
      if (!model.installed) { set({ at: 'offer', bytes: model.bytes }); return }
      onStart()
      const events = new Channel<Heard>()
      events.onmessage = heard => {
        if (turn.current !== mine) return
        if (heard.event === 'ended') {
          if (heard.kept) void write(heard.message)
          else set({ at: 'idle', note: heard.message })
        } else set(now => {
          if (heard.event === 'waiting') return { at: 'opening', waiting: true }
          const before = now.at === 'listening' ? now : { at: 'listening' as const, seconds: 0, level: 0 }
          return heard.event === 'silent' ? { ...before, silent: heard }
            : { ...before, seconds: heard.seconds, level: heard.level, ...(heard.level > 0 ? { silent: undefined } : {}) }
        })
      }
      await invoke('dictation_start', { microphone: name ?? null, events })
    } catch (error) { if (turn.current === mine) set({ at: 'idle', note: reason(error) }) }
  }
  const download = async () => {
    const mine = ++turn.current
    set({ at: 'loading', fraction: 0 })
    const progress = new Channel<{ stage: string; fraction?: number }>()
    progress.onmessage = event => { if (turn.current === mine && event.stage === 'downloading') set({ at: 'loading', fraction: event.fraction ?? 0 }) }
    try {
      await invoke('download_speech_model', { progress })
      if (turn.current === mine) set({ at: 'idle', note: 'Ready. Press the microphone and speak.' })
    } catch (error) { if (turn.current === mine) set({ at: 'idle', note: reason(error) }) }
  }
  const stopDownload = () => { turn.current += 1; void invoke('cancel_captions').catch(() => {}); set({ at: 'idle' }) }

  const listening = state.at === 'listening'
  const hearing = listening || state.at === 'opening'
  useEffect(() => {
    if (!hearing) return
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [hearing])

  const press = () => {
    if (listening) void write()
    else if (state.at === 'opening') cancel()
    else if (isTauri()) void listen()
    else set({ at: 'idle', note: 'Speaking works in the desktop app.' })
  }
  const working = state.at === 'writing' || state.at === 'loading'
  const name = listening ? 'Stop and write it down' : state.at === 'opening' ? 'Cancel' : 'Speak your request'
  const button = <button type="button" className={'compose-mic' + (listening ? ' on' : '')} aria-label={name} aria-pressed={listening} title={name} disabled={working} onClick={press}>
    {listening ? <Square size={14} aria-hidden="true" /> : working || state.at === 'opening' ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
  </button>

  const silent = listening ? state.silent : undefined
  const other = silent?.others[0]
  // Only what changes is read out, not every second that passes.
  const text = silent ? `No sound from ${silent.name || 'your microphone'}. Is it muted?`
    : listening ? 'Listening. Press the square when you’re done.'
      : state.at === 'opening' ? state.waiting ? 'Waiting for the microphone. If your computer asks, allow MiniVidCut to use it.' : 'Opening the microphone…'
        : state.at === 'writing' ? WRITING_TEXT[state.stage ?? 'listening']
          : state.at === 'offer' ? `To turn speech into words on this computer, MiniVidCut needs its speech model (${Math.round(state.bytes / 1_000_000)} MB, downloaded once). Captions use the same one.`
            : state.at === 'loading' ? `Downloading the speech model · ${Math.floor(state.fraction * 100)}%`
              : state.note
  const link = (label: string, act: () => void) => <button type="button" className="text-button" onClick={act}>{label}</button>
  const notice = text ? <div className="dictation">
    <span role="status">{text}</span>
    {listening && <><meter min={0} max={1} value={loudness(state.level)} aria-label="Microphone level" />
      <span className="dictation-time" aria-hidden="true">{Math.floor(state.seconds / 60)}:{String(Math.floor(state.seconds % 60)).padStart(2, '0')}</span></>}
    {other && link(`Use ${other}`, () => void listen(other))}
    {(hearing || state.at === 'writing') && link('Cancel', cancel)}
    {state.at === 'offer' && <span className="edit-actions"><button type="button" className="button primary small" onClick={() => void download()}>Download</button><button type="button" className="button ghost small" onClick={() => set({ at: 'idle' })}>Not now</button></span>}
    {state.at === 'loading' && link('Cancel', stopDownload)}
    {state.at === 'idle' && <>{state.again && link('Try again', () => void write())}{link('Dismiss', cancel)}</>}
  </div> : null
  return { button, notice }
}

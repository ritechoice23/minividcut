import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { LoaderCircle, Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { microphoneMessage, openMicrophone, type Microphone } from './microphone'

const LONGEST = 120
type State =
  | { at: 'idle'; note?: string }
  | { at: 'offer'; bytes: number }
  | { at: 'opening' | 'writing' }
  | { at: 'loading'; fraction: number }
  | { at: 'listening'; seconds: number }

/**
 * Speaking a request instead of typing it. The words are recognised on this computer by the same model
 * that writes captions, and land in the box for the person to check before sending.
 */
export function useDictation(insert: (words: string) => void): { button: ReactElement; notice: ReactElement | null } {
  const [state, set] = useState<State>({ at: 'idle' })
  const [level, meter] = useState(0)
  const microphone = useRef<Microphone | undefined>(undefined)
  const gone = useRef(false)
  const loading = useRef(false)
  const say = useRef(insert)
  say.current = insert
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      microphone.current?.close()
      if (loading.current) void invoke('cancel_captions').catch(() => {})
    }
  }, [])
  const listening = state.at === 'listening'
  useEffect(() => {
    if (!listening) return
    const started = Date.now()
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000)
      if (seconds >= LONGEST) microphone.current?.stop()
      else set(now => now.at === 'listening' ? { at: 'listening', seconds } : now)
    }, 250)
    return () => clearInterval(timer)
  }, [listening])

  const write = async (take: Blob) => {
    set({ at: 'writing' })
    try {
      const words = (await invoke<string>('dictate', new Uint8Array(await take.arrayBuffer()))).trim()
      if (gone.current) return
      if (words) say.current(words)
      set({ at: 'idle', note: words ? undefined : 'I did not catch any words. Try again, closer to the microphone.' })
    } catch (error) { if (!gone.current) set({ at: 'idle', note: microphoneMessage(error) }) }
  }
  const listen = async () => {
    set({ at: 'opening' })
    try {
      const model = await invoke<{ installed: boolean; bytes: number }>('caption_model')
      if (gone.current) return
      if (!model.installed) { set({ at: 'offer', bytes: model.bytes }); return }
      const opened = await openMicrophone({
        onLevel: meter,
        onEnd: ({ take, canceled }) => {
          microphone.current = undefined
          meter(0)
          if (gone.current) return
          if (take) void write(take)
          else set({ at: 'idle', note: canceled ? undefined : 'The microphone stopped before anything was recorded.' })
        },
      })
      if (gone.current) { opened.close(); return }
      microphone.current = opened
      opened.start()
      set({ at: 'listening', seconds: 0 })
    } catch (error) { if (!gone.current) set({ at: 'idle', note: microphoneMessage(error) }) }
  }
  const download = async () => {
    set({ at: 'loading', fraction: 0 })
    loading.current = true
    const progress = new Channel<{ stage: string; fraction?: number }>()
    progress.onmessage = event => { if (loading.current && event.stage === 'downloading') set({ at: 'loading', fraction: event.fraction ?? 0 }) }
    try {
      await invoke('download_speech_model', { progress })
      loading.current = false
      if (!gone.current) set({ at: 'idle', note: 'Ready. Press the microphone and speak.' })
    } catch (error) {
      const stopped = !loading.current
      loading.current = false
      if (!gone.current) set({ at: 'idle', note: stopped ? undefined : microphoneMessage(error) })
    }
  }
  const stopDownload = () => { loading.current = false; void invoke('cancel_captions').catch(() => {}) }

  const working = state.at === 'opening' || state.at === 'writing' || state.at === 'loading'
  const press = () => {
    if (listening) microphone.current?.stop()
    else if (isTauri()) void listen()
    else set({ at: 'idle', note: 'Dictation works in the desktop app.' })
  }
  const name = listening ? 'Stop and write it down' : 'Dictate the request'
  const button = <button type="button" className={'compose-mic' + (listening ? ' on' : '')} aria-label={name} aria-pressed={listening} title={name} disabled={working} onClick={press}>
    {listening ? <Square size={14} aria-hidden="true" /> : working ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
  </button>
  const text = state.at === 'listening' ? `Listening · ${Math.floor(state.seconds / 60)}:${String(state.seconds % 60).padStart(2, '0')}`
    : state.at === 'writing' ? 'Writing it down…'
      : state.at === 'offer' ? `To turn speech into words on this computer, MiniVidCut needs its speech model (${Math.round(state.bytes / 1_000_000)} MB, downloaded once). Captions use the same one.`
        : state.at === 'loading' ? `Downloading the speech model · ${Math.floor(state.fraction * 100)}%`
          : state.at === 'idle' ? state.note : undefined
  const notice = text ? <div className="dictation" onKeyDown={event => { if (event.key === 'Escape') microphone.current?.close() }}>
    <span role="status">{text}</span>
    {state.at === 'listening' && <><meter min={0} max={160} value={level} aria-label="Microphone level" /><button type="button" className="text-button" onClick={() => microphone.current?.close()}>Cancel</button></>}
    {state.at === 'offer' && <span className="edit-actions"><button type="button" className="button primary small" onClick={() => void download()}>Download</button><button type="button" className="button ghost small" onClick={() => set({ at: 'idle' })}>Not now</button></span>}
    {state.at === 'loading' && <button type="button" className="text-button" onClick={stopDownload}>Cancel</button>}
    {state.at === 'idle' && <button type="button" className="text-button" onClick={() => set({ at: 'idle' })}>Dismiss</button>}
  </div> : null
  return { button, notice }
}

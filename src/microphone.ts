// The microphone, for voiceovers. Nothing is kept or sent anywhere here.
import { Channel, invoke } from '@tauri-apps/api/core'
import type { Heard } from './dictation'

/** Only the Windows app's web view records dependably. Elsewhere the app itself does (src-tauri/src/voiceover.rs). */
const pageRecords = () => /Windows/.test(navigator.userAgent)

/** The microphones to choose from. `value` is what `openMicrophone` takes as its device. */
export async function microphones(): Promise<{ value: string; label: string }[]> {
  if (!pageRecords()) {
    const { inputs } = await invoke<{ inputs: { name: string; kind: string }[] }>('recording_inputs')
    return inputs.filter(input => input.kind === 'microphone').map(({ name }) => ({ value: name, label: name }))
  }
  const found = await navigator.mediaDevices?.enumerateDevices() ?? []
  return found.filter(input => input.kind === 'audioinput' && input.deviceId).map((input, at) => ({ value: input.deviceId, label: input.label || `Input ${at + 1}` }))
}

export type Microphone = {
  /** Starts recording; listening for the level begins as soon as the microphone opens. */
  start: () => void
  /** Ends and hands over what was recorded. */
  stop: () => void
  /** Ends and throws it away. */
  close: () => void
}

type Listener = {
  device?: string
  /** 0 to 255, about ten times a second. */
  onLevel: (level: number) => void
  /** Called once, whichever way it ends. No recording means nothing was captured, or it was thrown away. */
  onEnd: (end: { take?: Blob; canceled?: boolean; failed?: boolean }) => void
}

export const openMicrophone = (listener: Listener): Promise<Microphone> => pageRecords() ? openInPage(listener) : openInApp(listener)

/** The app listens, and hands over the take as a file once it ends. */
export function openInApp({ device, onLevel, onEnd }: Listener): Promise<Microphone> {
  return new Promise((resolve, reject) => {
    let opened = false, started = false, ended = false
    const end = (result: Parameters<Listener['onEnd']>[0]) => { if (!ended) { ended = true; onEnd(result) } }
    const close = () => { void invoke('voiceover_cancel').catch(() => {}); end({ canceled: true }) }
    const stop = () => {
      if (!started) return close()
      if (ended) return
      ended = true
      void invoke<ArrayBuffer>('voiceover_finish')
        .then(bytes => onEnd(bytes.byteLength ? { take: new Blob([bytes], { type: 'audio/wav' }) } : {}), () => onEnd({ failed: true }))
    }
    const events = new Channel<Heard>()
    events.onmessage = heard => {
      if (heard.event === 'ended') {
        if (!opened) { opened = true; reject(heard.message) }
        // What was said before a microphone was pulled out is still a take.
        else if (heard.kept && started) stop()
        else end({ failed: true })
        return
      }
      if (heard.event !== 'sound' || ended) return
      onLevel(Math.round(heard.level * 255))
      if (opened) return
      // Only now has the person allowed it, so the countdown never runs over a permission question.
      opened = true
      resolve({ start: () => { started = true; void invoke('voiceover_start').catch(() => {}) }, stop, close })
    }
    invoke('voiceover_open', { microphone: device || null, events }).catch(error => { opened = true; reject(error) })
  })
}

async function openInPage({ device, onLevel, onEnd }: Listener): Promise<Microphone> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: device ? { deviceId: { exact: device } } : true })
  const tracks = stream.getTracks()
  try {
    const recorder = new MediaRecorder(stream)
    const context = new AudioContext()
    const analyzer = context.createAnalyser()
    context.createMediaStreamSource(stream).connect(analyzer)
    const wave = new Uint8Array(analyzer.fftSize)
    const chunks: Blob[] = []
    const levels = window.setInterval(() => {
      analyzer.getByteTimeDomainData(wave)
      onLevel(Math.max(...wave) - Math.min(...wave))
    }, 100)
    let canceled = false
    let ended = false
    const end = (failed = false) => {
      if (ended) return
      ended = true
      clearInterval(levels)
      tracks.forEach(track => { track.onended = null; track.stop() })
      void context.close()
      onEnd({ canceled, failed, ...(chunks.length && !canceled && !failed ? { take: new Blob(chunks, { type: recorder.mimeType }) } : {}) })
    }
    const stop = () => { if (recorder.state === 'recording') recorder.stop(); else end() }
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    recorder.onstop = () => end()
    recorder.onerror = () => end(true)
    tracks.forEach(track => { track.onended = stop })
    return { start: () => recorder.start(1000), stop, close: () => { canceled = true; stop() } }
  } catch (error) {
    tracks.forEach(track => track.stop())
    throw error
  }
}

/** Why the microphone could not be used, and what to do about it. */
export function microphoneMessage(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'MiniVidCut may not use the microphone. Allow it in your computer’s privacy settings, then try again.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone found. Connect one and try again.'
  if (name === 'NotReadableError') return 'Another app is using the microphone. Close it and try again.'
  return typeof error === 'string' ? error : error instanceof Error ? error.message : 'The microphone could not be opened.'
}

// The microphone, for voiceovers and for dictating a request. Nothing is kept or sent anywhere here.

export type Microphone = {
  /** Starts recording; listening for the level begins as soon as the microphone opens. */
  start: () => void
  /** Ends and hands over what was recorded. */
  stop: () => void
  /** Ends and throws it away. */
  close: () => void
}

export async function openMicrophone({ device, onLevel, onEnd }: {
  device?: string
  /** 0 to 255, about ten times a second. */
  onLevel: (level: number) => void
  /** Called once, whichever way it ends. No recording means nothing was captured, or it was thrown away. */
  onEnd: (end: { take?: Blob; canceled?: boolean; failed?: boolean }) => void
}): Promise<Microphone> {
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

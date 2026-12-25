import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { microphoneMessage, openMicrophone, type Microphone } from './microphone'

/** Records one take after a countdown, and keeps it until it is used or thrown away. */
export function useVoiceTake() {
  const [status, note] = useState('')
  const [level, meter] = useState(0)
  const [take, keep] = useState<Blob>()
  const [recording, setRecording] = useState(false)
  const [saving, setSaving] = useState(false)
  const session = useRef<Microphone | undefined>(undefined)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; session.current?.close() } }, [])
  const start = async (device = '') => {
    if (!isTauri()) { note('Record in the desktop app.'); return }
    setRecording(true)
    keep(undefined)
    let countdown = 3, elapsed = 0, timer = 0
    try {
      const microphone = await openMicrophone({ device, onLevel: meter, onEnd: ({ take, canceled, failed }) => {
        clearInterval(timer); session.current = undefined
        if (!mounted.current) return
        setRecording(false); meter(0)
        if (take) { keep(take); note('Take ready. Use it or discard it.') }
        else note(failed ? 'Microphone stopped.' : canceled || countdown > 0 ? '' : 'No audio captured.')
      } })
      if (!mounted.current) { microphone.close(); return }
      session.current = microphone
      note('Starting in 3…')
      timer = window.setInterval(() => {
        if (countdown > 0) {
          countdown--
          if (countdown === 0) { microphone.start(); note('Recording…') } else note('Starting in ' + countdown + '…')
        } else {
          elapsed++; note('Recording · ' + elapsed + 's')
          if (elapsed >= 600) microphone.stop()
        }
      }, 1000)
    } catch (error) { note(microphoneMessage(error)); setRecording(false) }
  }
  /** Keeps the take as a file and hands over its path. The take stays when that or `use` fails. */
  const accept = async (use: (path: string) => void | Promise<void>) => {
    if (!take || saving) return
    setSaving(true)
    try {
      const path = await invoke<string>('edit_voice', new Uint8Array(await take.arrayBuffer()))
      if (mounted.current) { await use(path); keep(undefined); note('') }
    } catch (error) { note(error instanceof Error ? error.message : String(error)) } finally { setSaving(false) }
  }
  return { status, level, take, recording, saving, start, accept, stop: () => session.current?.stop(), discard: () => { keep(undefined); note('') } }
}

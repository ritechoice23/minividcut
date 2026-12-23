import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { recorder } from './client'
import { reason } from './prompts'
import { listening as listeningOn, type Preferences } from './studio'
import type { Input, Speaker } from './types'

/**
 * The cameras, microphones and speakers that can be used. While `watching`, it looks again every
 * couple of seconds, because the window is not always told when something is plugged in or pulled
 * out. Devices appear and disappear without pressing anything.
 */
export function useDevices({ watching, preferences, setError }: {
  watching: boolean; preferences: Preferences; setError: (problem: string) => void
}) {
  const [inputs, setInputs] = useState<Input[]>([])
  const [outputs, setOutputs] = useState<Speaker[]>([])
  const [screenSupported, setScreenSupported] = useState(true)
  const [scanning, setScanning] = useState(true)

  const scan = useRef<Promise<void> | null>(null)
  // A scan that finds the same devices changes nothing, so the lists never flicker.
  const look = useCallback((quiet: boolean) => {
    if (scan.current) return scan.current
    if (!quiet) setScanning(true)
    const same = <T,>(before: T, after: T) => JSON.stringify(before) === JSON.stringify(after) ? before : after
    scan.current = (async () => {
      try {
        const found = await recorder.inputs()
        setInputs(before => same(before, found.inputs))
        setOutputs(before => same(before, found.outputs))
        setScreenSupported(found.screenSupported)
      } catch (problem) { if (!quiet) setError(reason(problem)) } finally { scan.current = null; setScanning(false) }
    })()
    return scan.current
    // setError is a state setter, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const refresh = useCallback(() => look(false), [look])

  useEffect(() => {
    if (!watching) return
    void look(true)
    const timer = window.setInterval(() => { if (!document.hidden) void look(true) }, 2000)
    const back = () => { if (!document.hidden) void look(true) }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back) }
  }, [watching, look])

  /** Where the headphones listen, and how late. */
  const listening = useMemo(() => listeningOn(outputs, preferences), [outputs, preferences])

  return { inputs, outputs, screenSupported, scanning, refresh, listening }
}

import { useEffect, useRef, useState } from 'react'
import { recorder } from './client'
import type { Arrangement } from './layout'
import { reason } from './prompts'
import type { Session, Source } from './types'
import { onFocus, windowsMode } from './windows-client'
import { follow, isChosenWindow } from './windows'

/** Whether chosen windows follow the keyboard. On unless turned off. */
const FOLLOW_KEY = 'minividcut-recording-follow'

/**
 * Windows mode: the window list, whether the picture follows focus, and the window it is staying on
 * while an unticked one has the keyboard.
 */
export function useWindowsMode({ sources, scene, commit, paused, accept, setError, place }: {
  sources: Source[] | undefined; scene: Arrangement
  commit: (next: Arrangement, remembered?: boolean) => void
  /** The picture stays put while a region is being chosen or pictures are placed by hand. */
  paused: boolean
  accept: (next: Session) => void; setError: (problem: string) => void
  /** Gives windows that were just shared a place in the layouts. */
  place: (next: Session, keys: string[]) => void
}) {
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [following, setFollowing] = useState(() => localStorage.getItem(FOLLOW_KEY) !== 'off')
  const [held, setHeld] = useState<string | null>(null)
  const focusMoved = useRef<(id: string | null) => void>(() => {})
  useEffect(() => { localStorage.setItem(FOLLOW_KEY, following ? 'on' : 'off') }, [following])
  useEffect(() => {
    const off = onFocus(id => focusMoved.current(id))
    return () => { void off.then(stop => stop()) }
  }, [])
  focusMoved.current = id => {
    // A source picked to show alone stays until it is let go of.
    if (!following || paused || scene.alone) return
    const main = sources?.find(source => source.id === scene.order[0])
    if (id === null) { setHeld(isChosenWindow(main) ? main?.id ?? null : null); return }
    setHeld(null)
    if (!isChosenWindow(sources?.find(source => source.id === id))) return
    const next = follow(scene, id)
    // Not kept for Undo: focus moves too often to fill it.
    if (next !== scene) commit(next, false)
  }

  const share = async (keys: string[]) => {
    setBusy(true)
    try {
      const next = await windowsMode.add(keys)
      accept(next)
      place(next, keys)
      setChoosing(false)
      setProblem('')
      setError('')
    } catch (failure) {
      setProblem(reason(failure))
      // Windows added before the one that failed are still shared, so they still get a place.
      try { const now = await recorder.snapshot(); accept(now); place(now, keys) } catch { /* The error above says enough. */ }
    } finally { setBusy(false) }
  }
  return {
    choosing, busy, problem, share,
    /** The window the picture is staying on, while focus follows. */
    held: following && !scene.alone ? held : null,
    open: () => { setProblem(''); setChoosing(true) },
    close: () => setChoosing(false),
    /** The switch for following focus, shown while windows chosen in Windows mode are in the session. */
    followFocus: sources?.some(isChosenWindow) ? { on: following, set: (on: boolean) => { setFollowing(on); if (!on) setHeld(null) } } : null,
  }
}

import { useEffect, useRef } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { datedName } from '../projects.ts'
import type { Capture } from '../workspace'
import { recorder } from './client'
import type { Question } from './parts'
import { startPrompt } from './prompts'
import type { Preferences } from './studio'
import { isPicture, type Session } from './types'

type Run = (work: Promise<Session>) => Promise<Session | null>

/**
 * Starts a take, or continues the last one in a longer copy, after saying what is unusual about it.
 * Recording a display is explained once. A take nobody named is called after the moment it starts,
 * and a typed name is for one take: the next one is dated again.
 */
export function useStartTake({ session, canStart, shown, capture, preferences, remember, exporting, run, ask, onStart }: {
  session: Session | null; canStart: boolean; shown: string[]; capture: Capture; preferences: Preferences
  remember: (change: Partial<Preferences>) => void; exporting: boolean; run: Run; ask: (question: Question) => void
  /** Puts away what cannot stay open while recording. */
  onStart: () => void
}) {
  const displayExplained = useRef(false)
  const before = session?.sources ?? []
  const rename = (name: string) => session ? run(recorder.output({ ...session.output, name })) : null
  /** The last saved file: undefined before the session is known, null when there is none yet. */
  const saved = session ? session.saved?.path ?? null : undefined
  const last = useRef(saved)
  useEffect(() => {
    const finished = last.current !== undefined && Boolean(saved) && saved !== last.current
    last.current = saved
    if (!finished) return
    remember({ name: '' })
    void rename(datedName('Record'))
    // Only a newly saved take starts a new name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved])
  return (continuing = false) => {
    if (!canStart) return
    const previous = continuing ? session?.saved : null
    if (continuing && !previous) return
    const begin = async (silent: boolean) => {
      if (!preferences.name && !await rename(datedName('Record'))) return
      await run(recorder.start(preferences.countdown, silent, preferences.minimize, previous?.path))
    }
    onStart()
    const silent = !before.some(source => !isPicture(source.kind) && !source.muted && !source.away)
    const display = before.some(source => source.kind === 'display' && shown.includes(source.id)) && !displayExplained.current
    const prompt = startPrompt({
      previous: previous ?? null, silent, display, globalKeys: capture.globalKeys, screenControls: capture.screenControls,
      shield: Boolean(session?.shield), minimize: preferences.minimize, exporting,
    })
    if (!prompt) { void begin(false); return }
    ask({
      title: prompt.title, body: prompt.body,
      actions: [{ label: 'Cancel', run: () => {} }, { label: prompt.confirm, primary: true, run: () => { displayExplained.current ||= display; void begin(silent) } }],
    })
  }
}

/** Asked before a running take is thrown away. */
export const cancelQuestion = (cancel: () => void): Question => ({
  title: 'Cancel this recording?', body: 'What you just recorded is deleted for good. To keep it, use Stop & save.',
  actions: [{ label: 'Keep recording', primary: true, run: () => {} }, { label: 'Cancel recording', run: cancel }],
})

/**
 * Closing the window while a take or a stream runs asks first. Once closing is agreed to, the
 * window closes when saving finishes, unless saving went wrong.
 */
export function useCloseGuard({ session, active, run, stop, ask, onShow }: {
  session: Session | null; active: boolean; run: Run; stop: () => void
  ask: (question: Question) => void; onShow: () => void
}) {
  const closing = useRef(false)
  useEffect(() => {
    if (active || !closing.current) return
    closing.current = false
    // Stay open when saving went wrong, so the problem is seen. A cancelled countdown leaves nothing to save.
    // Closing was already agreed to, stream included, so it is not asked about again.
    if (!session?.problem) void (async () => { if (session?.live.on) await recorder.liveEnd().catch(() => {}); await getCurrentWindow().close() })()
    else onShow()
  }, [active, onShow, session])

  /** What to do when the native window asks to close. */
  return () => {
    if (session?.phase === 'finalizing') { closing.current = true; return }
    if (session?.phase === 'setup' && session.live.on) {
      ask({
        title: 'You are live', body: 'Closing MiniVidCut ends the stream on every destination.',
        actions: [{ label: 'Stay live', run: () => {} }, { label: 'End stream and close', primary: true, run: () => void (async () => {
          closing.current = true
          if (await run(recorder.liveEnd())) await getCurrentWindow().close()
        })() }],
      })
      return
    }
    ask({
      title: 'A recording is in progress', body: `Stop and save it before closing, or keep recording.${session?.live.on ? ' Closing also ends the stream.' : ''}`,
      actions: [{ label: 'Keep recording', run: () => {} }, { label: 'Stop and save', primary: true, run: () => { closing.current = true; stop() } }],
    })
  }
}

/** Whether a key press belongs to something being typed or chosen, so a shortcut must leave it alone. */
export const typing = (event: KeyboardEvent) => {
  // Our drop-down is a button, not a <select>, so it has to be named here too or a
  // shortcut would fire while its list is open.
  const field = (event.target as HTMLElement).closest?.('input:not([type="range"]), select, textarea, dialog, [role="combobox"]')
  return Boolean(field) || event.repeat || event.ctrlKey || event.altKey || event.metaKey
}

/** M marks a moment while a take runs, unless something is being typed or a region is being chosen. */
export function useMarkShortcut({ hidden, cropping, capturing, mark }: {
  hidden: boolean; cropping: string | null; capturing: boolean; mark: () => void
}) {
  useEffect(() => {
    if (hidden || cropping || !capturing) return
    const key = (event: KeyboardEvent) => {
      if (typing(event) || event.key.toLowerCase() !== 'm') return
      event.preventDefault()
      mark()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [hidden, cropping, capturing, mark])
}

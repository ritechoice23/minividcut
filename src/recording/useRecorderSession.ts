import { useCallback, useEffect, useRef, useState } from 'react'
import { datedName } from '../projects.ts'
import type { Capture } from '../workspace'
import { connectPreview, onCloseRequest, onSession, recorder } from './client'
import { reason } from './prompts'
import { adoptedScenes, type Scenes } from './scenes'
import type { Preferences } from './studio'
import type { Session, Source } from './types'

/** The native session as last reported, and the one way to send it a change. */
export function useRecorderSession() {
  const [session, setSession] = useState<Session | null>(null)
  const [error, setError] = useState('')
  /** The last scene revision sent, counted on from the one the session reported first. */
  const revision = useRef(0)

  // Later reports always win, whichever of an event or a reply arrives first.
  const accept = useCallback((next: Session) => setSession(current => current && current.sequence > next.sequence ? current : next), [])
  const run = useCallback(async (work: Promise<Session>) => {
    try {
      const next = await work
      accept(next)
      setError('')
      return next
    } catch (problem) {
      setError(reason(problem))
      return null
    }
  }, [accept])
  /** Shows a change to one source straight away, before the session confirms it. */
  const patchSource = (id: string, change: Partial<Source>) => setSession(value => value && {
    ...value, sources: value.sources.map(source => source.id === id ? { ...source, ...change } : source),
  })

  return { session, setSession, error, setError, revision, accept, run, patchSource }
}

type Recorder = ReturnType<typeof useRecorderSession>

/**
 * Takes over the native session once, when the view opens: reports, the close button, the preview
 * and the devices. A new session gets the saved settings. Nothing is opened here: cameras and
 * microphones start only when someone adds them.
 */
export function useRecorderStartup({ recorder: { accept, run, setError, revision }, capture, preferences, refresh, adopt, closeRequest }: {
  recorder: Recorder; capture: Capture; preferences: Preferences
  refresh: () => Promise<void>
  /** Shows what a session that kept going while the window reloaded is drawing. */
  adopt: (scenes: Scenes, selected: string | null) => void
  /** Asked when the window is about to close. The latest one is used. */
  closeRequest: () => void
}) {
  const latestCloseRequest = useRef(closeRequest)
  latestCloseRequest.current = closeRequest
  useEffect(() => {
    // Reports that arrive before the first snapshot is taken over wait for it. Showing the session
    // sooner would send a layout, and then start counting its revisions again.
    let started = false
    let early: Session | null = null
    const events = [onSession(next => { if (started) accept(next); else early = next }), onCloseRequest(() => latestCloseRequest.current())]
    void (async () => {
      let current: Session
      try { current = await recorder.snapshot() } catch (problem) { setError(reason(problem)); return }
      revision.current = current.scene.revision
      // The window was reloaded while the session kept going, so take over what it shows.
      const adopted = adoptedScenes(current)
      if (adopted) adopt(adopted.scenes, adopted.selected)
      started = true
      accept(current)
      if (early) accept(early)
      void connectPreview().catch(problem => setError(reason(problem)))
      void refresh()
      if (adopted) return
      const { resolution, portrait, fps, quality, container, separateTracks, name } = preferences
      await run(recorder.output({ resolution, portrait, fps, quality, container, separateTracks, name: name || datedName('Record'), folder: preferences.folder || current.output.folder }))
      await run(recorder.shield(capture.screenControls && preferences.shield))
      await run(recorder.master(preferences.master))
      await run(recorder.monitorLevel(preferences.monitorLevel))
    })()
    const plugged = () => void refresh()
    navigator.mediaDevices?.addEventListener('devicechange', plugged)
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', plugged)
      for (const event of events) void event.then(stop => stop())
    }
    // Runs once. Later changes are sent as they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

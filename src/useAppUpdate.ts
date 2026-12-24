import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { check as checkTauri, type Update as TauriUpdate } from '@tauri-apps/plugin-updater'
import { canStartUpdate, createDownloadTracker, createPendingInstall, describeUpdateError, parseReleaseNotes, updateReducer,
  type UpdateInfo, type UpdateStatus } from './updates'

const SNOOZE_KEY = 'minividcut.update.snoozed'

export type { UpdateInfo, UpdateStatus }
export type AppUpdate = {
  status: UpdateStatus
  checkForUpdates: (manual?: boolean) => Promise<void>
  download: (background?: boolean) => Promise<void>
  install: () => Promise<void>
  retry: () => Promise<void>
  skipVersion: () => void
  detailsOpen: boolean
  setDetailsOpen: (open: boolean) => void
}

const infoFrom = (update: TauriUpdate): UpdateInfo => ({
  currentVersion: update.currentVersion,
  version: update.version,
  notes: parseReleaseNotes(update.body),
})

/** True while a recording, a live stream or an export would be lost if the app ended. */
const appBusy = () => invoke<string | null>('app_busy').then(Boolean, () => false)

const detailFrom = (error: unknown) => error instanceof Error ? error.message : String(error)

export function useAppUpdate(): AppUpdate {
  const [status, dispatch] = useReducer(updateReducer, { phase: 'idle' } as UpdateStatus)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const statusRef = useRef(status)
  statusRef.current = status
  const updateRef = useRef<TauriUpdate | null>(null)
  const pending = useRef(createPendingInstall(localStorage))
  const busy = useRef(false)
  const failedStage = useRef<'download' | 'install'>('download')

  // A window left open can hold release information from before the release files were
  // refreshed, so a failed download re-reads it instead of trusting what it fetched at launch.
  const refreshUpdate = useCallback(async () => {
    const fresh = await checkTauri({ timeout: 20_000 })
    if (fresh) {
      await updateRef.current?.close().catch(() => {})
      updateRef.current = fresh
    }
    return fresh
  }, [])

  const checkForUpdates = useCallback(async (manual = false) => {
    if (busy.current) return
    if (statusRef.current.phase === 'ready') {
      if (manual) setDetailsOpen(true)
      return
    }
    busy.current = true
    dispatch({ type: 'checking' })
    try {
      const found = await checkTauri({ timeout: 20_000 })
      await updateRef.current?.close().catch(() => {})
      updateRef.current = found
      if (!found) {
        dispatch({ type: 'current' })
        return
      }
      const info = infoFrom(found)
      const snoozed = manual ? null : localStorage.getItem(SNOOZE_KEY)
      setDetailsOpen(snoozed !== found.version)
      dispatch(snoozed === found.version ? { type: 'idle' } : { type: 'available', info })
    } catch (error) {
      updateRef.current = null
      setDetailsOpen(manual)
      dispatch(manual
        ? { type: 'error', message: 'Couldn’t check for updates. Check your connection and try again.', detail: detailFrom(error) }
        : { type: 'idle' })
    } finally {
      busy.current = false
    }
  }, [])

  const download = useCallback(async (background = false) => {
    const found = updateRef.current
    if (!found || busy.current || !canStartUpdate(statusRef.current.phase, failedStage.current, 'download')) return
    const retrying = statusRef.current.phase === 'error'
    busy.current = true
    failedStage.current = 'download'
    setDetailsOpen(!background)
    let target = found
    let lastError: unknown
    try {
      // Download only. The editor stays usable, and installing waits for the
      // user to close the editor or confirm a restart.
      // The first failure re-reads the release information and tries once more.
      for (let attempt = 0; attempt < 2; attempt++) {
        const tracker = createDownloadTracker()
        dispatch({ type: 'download', info: infoFrom(target), snapshot: tracker.snapshot() })
        try {
          if (retrying && attempt === 0) {
            target = await refreshUpdate().catch(() => null) ?? target
            dispatch({ type: 'download', info: infoFrom(target), snapshot: tracker.snapshot() })
          }
          await target.download(event => dispatch({ type: 'progress', snapshot: tracker.apply(event) }))
          dispatch({ type: 'ready' })
          setDetailsOpen(true)
          return
        } catch (error) {
          lastError = error
          if (attempt === 0) {
            const fresh = await refreshUpdate().catch(() => null)
            if (!fresh) break
            target = fresh
          }
        }
      }
      const detail = detailFrom(lastError)
      dispatch({ type: 'error', message: describeUpdateError(detail, 'download'), detail })
      setDetailsOpen(true)
    } finally {
      busy.current = false
    }
  }, [refreshUpdate])

  const install = useCallback(async () => {
    const found = updateRef.current
    if (!found || busy.current || !canStartUpdate(statusRef.current.phase, failedStage.current, 'install')) return
    busy.current = true
    failedStage.current = 'install'
    try {
      if (await appBusy()) {
        dispatch({ type: 'error', message: 'A recording, live stream or export is still running. Finish it, then restart to update.', detail: '' })
        setDetailsOpen(true)
        return
      }
      dispatch({ type: 'installing' })
      // On Windows this exits the app and launches the installer; the installer
      // relaunches MiniVidCut on the new version when it finishes.
      window.dispatchEvent(new Event('pagehide'))
      await found.install({ restartAfterInstall: true })
    } catch (error) {
      const detail = detailFrom(error)
      dispatch({ type: 'error', message: describeUpdateError(detail, 'install'), detail })
      setDetailsOpen(true)
    } finally {
      busy.current = false
    }
  }, [])

  const retry = useCallback(async () => {
    if (!updateRef.current) await checkForUpdates(true)
    else if (failedStage.current === 'install') await install()
    else await download()
  }, [checkForUpdates, install, download])

  const skipVersion = useCallback(() => {
    if (busy.current || statusRef.current.phase !== 'available') return
    const found = updateRef.current
    if (found) {
      localStorage.setItem(SNOOZE_KEY, found.version)
      void found.close().catch(() => {})
      updateRef.current = null
    }
    setDetailsOpen(false)
    dispatch({ type: 'idle' })
  }, [])

  // Never interrupt work: a downloaded update waits and installs quietly when
  // the user closes MiniVidCut. "Restart now" is only there for those who want it.
  useEffect(() => {
    if (!isTauri() || status.phase !== 'ready') return
    let stop: (() => void) | undefined
    let disposed = false
    void getCurrentWindow().onCloseRequested(async event => {
      // The app asks about unfinished work itself, and only then closes.
      if (await appBusy()) return event.preventDefault()
      const found = updateRef.current
      if (!found || busy.current) return
      event.preventDefault()
      busy.current = true
      // Let the editor save its recovery draft before the installer takes over.
      window.dispatchEvent(new Event('pagehide'))
      try {
        // Windows: launches the passive installer and exits the app.
        await found.install({ restartAfterInstall: false })
      } catch {
        busy.current = false
        await getCurrentWindow().destroy()
      }
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten })
    return () => { disposed = true; stop?.() }
  }, [status.phase])

  useEffect(() => {
    if (!isTauri()) return
    // Older versions installed a deferred update at launch, which blocked the
    // editor. Forget that flag; the normal background check picks the update up.
    pending.current.consume()
    const timer = window.setTimeout(() => { void checkForUpdates() }, 4000)
    return () => window.clearTimeout(timer)
  }, [checkForUpdates])

  return { status, checkForUpdates, download, install, retry, skipVersion, detailsOpen, setDetailsOpen }
}

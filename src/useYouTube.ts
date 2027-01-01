import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { EMPTY_YOUTUBE, removeChannel, upsertChannel, youtubeMessage } from './youtube'
import type { YouTubeChannel, YouTubeStatus } from './youtube'

/**
 * The connected YouTube channels and the actions on them. `busy` is 'connect'
 * while the browser sign-in is open, or the id of the channel being disconnected.
 * `active` is false while the page holding this is hidden; it loads when shown.
 */
export function useYouTube(active = true) {
  const [status, setStatus] = useState<YouTubeStatus>(EMPTY_YOUTUBE)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const working = useRef(false)

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<YouTubeStatus>('youtube_status'))
    } catch { /* not running inside the app: nothing to connect to */ }
    setLoaded(true)
  }, [])

  useEffect(() => { if (active) void refresh() }, [active, refresh])

  /** Opens the browser sign-in. Resolves with the channel, or null when it did not finish. */
  const signIn = useCallback(async (live: boolean): Promise<YouTubeChannel | null> => {
    if (working.current) return null
    working.current = true
    setBusy('connect')
    setError('')
    try {
      const channel = await invoke<YouTubeChannel>('youtube_connect', { live })
      setStatus(current => ({ ...current, channels: upsertChannel(current.channels, channel) }))
      return channel
    } catch (failure) {
      setError(youtubeMessage(failure))
      return null
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [])

  const connect = useCallback(() => signIn(false), [signIn])
  /** The same sign-in, which also asks to go live on the channel. */
  const connectLive = useCallback(() => signIn(true), [signIn])

  const cancelConnect = useCallback(() => { void invoke('youtube_cancel_connect').catch(() => {}) }, [])

  const disconnect = useCallback(async (id: string) => {
    if (working.current) return
    working.current = true
    setBusy(id)
    setError('')
    try {
      await invoke('youtube_disconnect', { channelId: id })
      setStatus(current => ({ ...current, channels: removeChannel(current.channels, id) }))
    } catch (failure) {
      setError(youtubeMessage(failure))
      await refresh()
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [refresh])

  return { ...status, loaded, busy, error, connect, connectLive, cancelConnect, disconnect, refresh }
}

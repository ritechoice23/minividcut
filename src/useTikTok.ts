import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { EMPTY_TIKTOK, removeAccount, upsertAccount } from './tiktok'
import { tiktokMessage } from './youtube'
import type { TikTokAccount, TikTokStatus } from './tiktok'

/**
 * The connected TikTok accounts and the actions on them. `busy` is 'connect'
 * while the browser sign-in is open, or the id of the account being disconnected.
 * `active` is false while the page holding this is hidden; it loads when shown.
 */
export function useTikTok(active = true) {
  const [status, setStatus] = useState<TikTokStatus>(EMPTY_TIKTOK)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const working = useRef(false)

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<TikTokStatus>('tiktok_status'))
    } catch { /* not running inside the app: nothing to connect to */ }
    setLoaded(true)
  }, [])

  useEffect(() => { if (active) void refresh() }, [active, refresh])

  /** Opens the browser sign-in. Resolves with the account, or null when it did not finish. */
  const connect = useCallback(async (): Promise<TikTokAccount | null> => {
    if (working.current) return null
    working.current = true
    setBusy('connect')
    setError('')
    try {
      const account = await invoke<TikTokAccount>('tiktok_connect')
      setStatus(current => ({ ...current, accounts: upsertAccount(current.accounts, account) }))
      return account
    } catch (failure) {
      setError(tiktokMessage(failure))
      return null
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [])

  const cancelConnect = useCallback(() => { void invoke('tiktok_cancel_connect').catch(() => {}) }, [])

  const disconnect = useCallback(async (id: string) => {
    if (working.current) return
    working.current = true
    setBusy(id)
    setError('')
    try {
      await invoke('tiktok_disconnect', { accountId: id })
      setStatus(current => ({ ...current, accounts: removeAccount(current.accounts, id) }))
    } catch (failure) {
      setError(tiktokMessage(failure))
      await refresh()
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [refresh])

  return { ...status, loaded, busy, error, connect, cancelConnect, disconnect, refresh }
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { EMPTY_META, removeAccount, upsertAccounts } from './meta'
import { metaMessage } from './youtube'
import type { MetaAccount, MetaStatus } from './meta'

/**
 * The connected Facebook Pages and Instagram accounts and the actions on them.
 * `busy` is 'connect' while the browser sign-in is open, or the id of the account
 * being disconnected. `active` is false while the page holding this is hidden; it loads when shown.
 */
export function useMeta(active = true) {
  const [status, setStatus] = useState<MetaStatus>(EMPTY_META)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const working = useRef(false)

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<MetaStatus>('meta_status'))
    } catch { /* not running inside the app: nothing to connect to */ }
    setLoaded(true)
  }, [])

  useEffect(() => { if (active) void refresh() }, [active, refresh])

  /** Opens the browser sign-in. Resolves with the accounts it connected, or an empty list when it did not finish. */
  const connect = useCallback(async (): Promise<MetaAccount[]> => {
    if (working.current) return []
    working.current = true
    setBusy('connect')
    setError('')
    try {
      const accounts = await invoke<MetaAccount[]>('meta_connect')
      setStatus(current => ({ ...current, accounts: upsertAccounts(current.accounts, accounts) }))
      return accounts
    } catch (failure) {
      setError(metaMessage(failure))
      return []
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [])

  const cancelConnect = useCallback(() => { void invoke('meta_cancel_connect').catch(() => {}) }, [])

  const disconnect = useCallback(async (id: string) => {
    if (working.current) return
    working.current = true
    setBusy(id)
    setError('')
    try {
      await invoke('meta_disconnect', { accountId: id })
      setStatus(current => ({ ...current, accounts: removeAccount(current.accounts, id) }))
    } catch (failure) {
      setError(metaMessage(failure))
      await refresh()
    } finally {
      working.current = false
      setBusy(null)
    }
  }, [refresh])

  return { ...status, loaded, busy, error, connect, cancelConnect, disconnect, refresh }
}

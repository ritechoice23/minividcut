import { useEffect, useState } from 'react'
import { recorder, type Pairing } from './client'
import { reason } from './prompts'
import type { Session } from './types'

/**
 * Pairing a phone as a camera. The code is put away once the phone is live or gone, and a pairing
 * that is still waiting is cancelled when the tab is left.
 */
export function usePhonePairing({ session, hidden, accept, run, setError, onStart, onPaired }: {
  session: Session | null; hidden: boolean
  accept: (next: Session) => void; run: (work: Promise<Session>) => Promise<Session | null>; setError: (problem: string) => void
  /** Called as pairing starts. */
  onStart: () => void
  /** Called with the session a new phone was added to. Not called when a phone is paired again. */
  onPaired: (next: Session) => void
}) {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [busy, setBusy] = useState(false)
  const source = session?.sources.find(item => item.kind === 'phone' && item.deviceId === pairing?.room)
  useEffect(() => {
    if (pairing && (source?.status === 'live' || !source)) setPairing(null)
    else if (pairing && hidden) {
      void runCancel(pairing.room)
      setPairing(null)
    }
    async function runCancel(room: string) {
      try { await recorder.cancelPairing(room) } catch (problem) { setError(reason(problem)) }
    }
    // setError is a state setter, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairing, source, hidden])

  /** Pairs a new phone, or pairs the phone that is `replace` again. */
  const pair = async (replace?: string) => {
    if (busy) return
    setBusy(true)
    onStart()
    try {
      const next = await recorder.pairPhone(replace)
      accept(next.session)
      if (!replace) onPaired(next.session)
      setError('')
      setPairing(next)
    } catch (problem) { setError(reason(problem)) }
    finally { setBusy(false) }
  }
  const close = () => {
    if (pairing) void run(recorder.cancelPairing(pairing.room))
    setPairing(null)
  }
  return { pairing, busy, source, pair, close }
}

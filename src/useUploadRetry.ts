import { useEffect, useRef } from 'react'
import type { Dispatch } from 'react'
import { passingFailures, retryPause } from './publish-retry'
import type { PublishAction, PublishBatch, RetryLater } from './publish'

/** Sends uploads again once what stopped them has passed: after a pause, or as soon as the connection is back. */
export function useUploadRetry(batch: PublishBatch | null, dispatch: Dispatch<PublishAction>) {
  const tries = useRef(0)
  const arrived = batch?.units.filter(unit => unit.state.status === 'published').length ?? 0
  useEffect(() => { tries.current = 0 }, [arrived])
  useRetry('connection', batch, dispatch, tries)
  useRetry('limit', batch, dispatch, tries)
}

function useRetry(reason: RetryLater, batch: PublishBatch | null, dispatch: Dispatch<PublishAction>, tries: { current: number }) {
  const waiting = passingFailures(batch, reason).join(',')
  useEffect(() => {
    if (!waiting) return
    const again = () => {
      tries.current += 1
      dispatch({ type: 'retry', indices: waiting.split(',').map(Number) })
    }
    const timer = setTimeout(again, retryPause(reason, tries.current))
    if (reason === 'connection') window.addEventListener('online', again)
    return () => { clearTimeout(timer); window.removeEventListener('online', again) }
  }, [waiting, reason, dispatch, tries])
}

import { useEffect, useState } from 'react'
import { recorder } from './client'
import type { Session, Source } from './types'

/**
 * The picture whose region is being chosen, and a shared screen area that waits for its region
 * before it joins the layout. Leaving the tab, or losing the source, puts the crop tool away.
 */
export function useCropping({ hidden, ready, pictures, run, setArranging }: {
  hidden: boolean; ready: boolean; pictures: Source[]
  run: (work: Promise<Session>) => Promise<Session | null>
  setArranging: (on: boolean) => void
}) {
  /** A screen area that was shared and feeds only the crop preview until Apply. */
  const [pendingArea, setPendingArea] = useState<string | null>(null)
  const [cropping, setCropping] = useState<string | null>(null)
  useEffect(() => {
    if (hidden) {
      setArranging(false)
      setCropping(null)
      if (pendingArea) { void run(recorder.remove(pendingArea)); setPendingArea(null) }
    }
    // setArranging is a state setter, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, run, pendingArea])

  const cropSource = pictures.find(source => source.id === cropping) ?? null
  const focus = cropSource?.id ?? null
  useEffect(() => {
    if (cropping && (!cropSource || cropSource.status === 'lost') && !hidden) {
      if (pendingArea && cropSource) void run(recorder.remove(pendingArea))
      setPendingArea(null)
      setCropping(null)
    }
  }, [cropping, pendingArea, cropSource, hidden, run])
  // The preview shows the whole source while its region is being chosen.
  useEffect(() => { if (ready) void run(recorder.focus(focus)) }, [focus, ready, run])

  return {
    cropping, setCropping, pendingArea, setPendingArea, cropSource,
    /** Opens the crop tool for a screen area that was just shared. */
    startArea: (id: string) => { setPendingArea(id); setCropping(id) },
  }
}

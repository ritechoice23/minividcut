import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useSyncExternalStore } from 'react'
import type { Media } from './edit-doc.ts'
import { createShotSearch, searchable } from './shots.ts'

/** One for the whole app, so Settings, Media and the assistant all know the same. */
export const shotSearch = createShotSearch({
  call: (command, args) => invoke(command, args),
  follow: (command, args, report) => {
    const progress = new Channel<any>()
    progress.onmessage = report
    return invoke(command, { ...args, progress })
  },
})

export const useShotSearch = () => useSyncExternalStore(shotSearch.subscribe, shotSearch.get)

/** Keeps the files of the open edit ready to be searched, while Edits is on screen. */
export function useSearchableMedia(media: readonly Media[] | undefined, missing: ReadonlySet<string>, hidden: boolean) {
  const paths = searchable(media ?? []).filter(file => !missing.has(file.id)).map(file => file.path)
  const key = paths.join('\n')
  useEffect(() => { if (isTauri() && !hidden) void shotSearch.refresh().then(() => shotSearch.want(key ? key.split('\n') : [])) }, [key, hidden])
}

import { useSyncExternalStore } from 'react'

/** Whether caption changes go to every clip or only to the selected one. The library and the Inspector share it. */
export type CaptionScope = 'all' | 'one'
let scope: CaptionScope = 'all'
const watching = new Set<() => void>()
export const captionScope = () => scope
export const setCaptionScope = (next: CaptionScope) => { scope = next; watching.forEach(tell => tell()) }
export const useCaptionScope = () => useSyncExternalStore(tell => { watching.add(tell); return () => { watching.delete(tell) } }, captionScope)

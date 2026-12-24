import { useSyncExternalStore } from 'react'

/** Whether caption changes go to every clip or only to the selected one. The library and the Inspector share it. */
export type CaptionScope = 'all' | 'one'
let scope: CaptionScope = 'all'
const watching = new Set<() => void>()
export const captionScope = () => scope
export const setCaptionScope = (next: CaptionScope) => { scope = next; watching.forEach(tell => tell()) }
export const useCaptionScope = () => useSyncExternalStore(tell => { watching.add(tell); return () => { watching.delete(tell) } }, captionScope)

/** Whether the Captions panel shows how they look or what they say. The caption menus open either. */
export type CaptionView = 'style' | 'text'
let view: CaptionView = 'style'
export const setCaptionView = (next: CaptionView) => { view = next; watching.forEach(tell => tell()) }
export const useCaptionView = () => useSyncExternalStore(tell => { watching.add(tell); return () => { watching.delete(tell) } }, () => view)

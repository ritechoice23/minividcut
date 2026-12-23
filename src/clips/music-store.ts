// The Clips preview's music: the audio element that plays it and the file it plays. The music
// itself is saved in the project; this is only what the preview needs to play it.
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { effectiveMusic, musicTrackKey } from '../music.ts'
import { selectSelectedClip, useClipDocument } from './document-store.ts'
import { useSession } from './session-store.ts'

export type PreviewMusic = { key: string; path: string }

/** The music file ready to play, and which track it is for. */
export const musicStore = createStore<{ previewMusic: PreviewMusic | null }>(() => ({ previewMusic: null }))

export function setPreviewMusic(next: PreviewMusic | null | ((current: PreviewMusic | null) => PreviewMusic | null)) {
  musicStore.setState(state => {
    const value = typeof next === 'function' ? next(state.previewMusic) : next
    return value === state.previewMusic ? state : { previewMusic: value }
  })
}

/** The audio element playing the preview's music. */
export const musicPlayer: { current: HTMLAudioElement | null } = { current: null }

/** Hands the preview a new music element; the old one stops. */
export function setMusicPlayer(audio: HTMLAudioElement | null) {
  if (musicPlayer.current !== audio) musicPlayer.current?.pause()
  musicPlayer.current = audio
}

/** The music that plays now: the selected clip's own, or the project's. */
export function useActiveMusic() {
  const projectMusic = useClipDocument(state => state.projectMusic)
  const clipMusic = useClipDocument(state => selectSelectedClip(state)?.music)
  return effectiveMusic(projectMusic, clipMusic)
}

/** The file to play for the active music, or '' until it is ready. */
export function useMusicPath() {
  const track = useActiveMusic()?.track
  const key = track ? musicTrackKey(track) : ''
  return useStore(musicStore, state => state.previewMusic?.key === key ? state.previewMusic.path : '')
}

/** The preview plays the video itself or a ready copy, so music can be mixed with it. */
export const useCanMixPreview = () => useSession(state => state.preview !== 'preparing' && state.preview !== 'unavailable')

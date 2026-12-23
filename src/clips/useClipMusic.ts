// Music and intro/outro for the Clips editor: which track plays, keeping the preview's music in step
// with the video, and changing the project's or a clip's music and bookends.
import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Bookend, Bookends } from '../bookends'
import {
  DEFAULT_MUSIC_VOLUME, effectiveMusic, kainoKey, mixStorageKey, musicGain, musicPosition, musicTrackKey,
  type KainoCollection, type Music,
} from '../music'
import type { ImportedTrack } from '../MusicMenu'
import { message, setClips, setProjectBookends, setProjectMusic } from './editor-shared'
import { importLock, sourceRequest, useSession, videoElement } from './session-store'
import { setNotice, useUi } from './ui-store'
import { exportLock } from './export-store'
import { selectSelectedClip, useClipDocument } from './document-store'

export type ClipMusicContext = {
  previewRate: number
  recordEdit: (includeFrame?: boolean) => void
  recordRapidEdit: () => void
}

export function useClipMusic(context: ClipMusicContext) {
  const { previewRate, recordEdit, recordRapidEdit } = context
  const range = useClipDocument(state => state.range)
  const projectMusic = useClipDocument(state => state.projectMusic)
  const selectedClip = useClipDocument(selectSelectedClip)
  const muted = useUi(state => state.muted)
  const previewVolume = useUi(state => state.previewVolume)
  const previewPath = useSession(state => state.previewPath)
  const preview = useSession(state => state.preview)
  const video = videoElement
  const [musicCacheRevision, setMusicCacheRevision] = useState(0)
  const [importedTracks, setImportedTracks] = useState<ImportedTrack[]>([])
  const musicPlayer = useRef<HTMLAudioElement>(null)
  const setMusicPlayer = useCallback((audio: HTMLAudioElement | null) => {
    if (musicPlayer.current !== audio) musicPlayer.current?.pause()
    musicPlayer.current = audio
  }, [])
  const musicPaths = useRef(new Map<string, string>())
  const importMusicRef = useRef<(path: string, scope: 'project' | 'clip') => Promise<void>>(async () => {})
  const [previewMusic, setPreviewMusic] = useState<{ key: string; path: string } | null>(null)

  const activeMusic = effectiveMusic(projectMusic, selectedClip?.music)
  const musicTrack = activeMusic?.track
  const musicKey = musicTrack ? musicTrackKey(musicTrack) : ''
  const musicPath = previewMusic?.key === musicKey ? previewMusic.path : ''
  const canMixPreview = preview !== 'preparing' && preview !== 'unavailable'

  useEffect(() => {
    if (!musicKey || !musicTrack) return
    const cached = musicPaths.current.get(musicKey)
    if (cached) {
      setPreviewMusic({ key: musicKey, path: cached })
      return
    }
    let active = true
    void invoke<string>('open_music', { track: musicTrack }).then(path => {
      if (active) setPreviewMusic({ key: musicKey, path })
    }).catch(error => {
      if (active) setNotice(message(error))
    })
    return () => { active = false }
  }, [musicKey, musicTrack, musicCacheRevision])

  useEffect(() => {
    void invoke<ImportedTrack[]>('local_imported_tracks')
      .then(setImportedTracks)
      .catch(() => {})
  }, [])

  const refreshKainoTrack = (id: string, removed: boolean, collection: KainoCollection = 'music') => {
    const key = kainoKey(id, collection)
    if (removed) {
      musicPaths.current.delete(key)
      setPreviewMusic(current => current?.key === key ? null : current)
    }
    if (musicKey === key) {
      if (!removed) setNotice('')
      setMusicCacheRevision(revision => revision + 1)
    }
  }

  const syncMusic = useCallback((force = false) => {
    const audio = musicPlayer.current
    const player = video.current
    if (!audio || !player) return
    // The music runs in the exported file's time, which is the footage's time divided by the clip's speed.
    const fileTime = range.start + Math.max(0, player.currentTime - range.start) / previewRate
    const fileEnd = range.start + (range.end - range.start) / previewRate
    const gain = musicGain(fileTime, range.start, fileEnd, activeMusic?.fade)
    audio.volume = (activeMusic?.volume ?? 0) * previewVolume / 10_000 * gain
    audio.muted = muted
    if (audio.readyState === 0) return
    const target = musicPosition(fileTime, range.start, audio.duration, activeMusic?.start)
    const drift = Math.abs(audio.currentTime - target)
    if (force || Math.min(drift, Math.max(0, audio.duration - drift)) > 0.25) audio.currentTime = target
    if (player.paused || player.ended || player.seeking || player.readyState < 3 ||
        player.currentTime < range.start || player.currentTime >= range.end) {
      audio.pause()
    } else if (audio.paused) {
      void audio.play().catch(error => {
        if (error?.name !== 'AbortError') setNotice('Could not play the music preview.')
      })
    }
  }, [activeMusic?.volume, activeMusic?.start, activeMusic?.fade, muted, previewVolume, range.start, range.end, previewRate])

  useEffect(() => {
    syncMusic()
  }, [syncMusic, musicPath])

  // Plays the footage at the selected clip's speed only while the playhead is inside it; outside the clip it is normal.
  // The joined preview (intro, outro or cuts) is drawn by its own clock and plays at normal speed.
  useEffect(() => {
    const player = video.current
    if (!player) return
    player.preservesPitch = true
    const apply = () => {
      const inside = player.currentTime >= range.start - 0.05 && player.currentTime < range.end
      const wanted = inside ? previewRate : 1
      if (player.playbackRate !== wanted) player.playbackRate = wanted
      syncMusic()
    }
    apply()
    for (const name of ['timeupdate', 'play', 'seeked', 'loadedmetadata']) player.addEventListener(name, apply)
    return () => {
      for (const name of ['timeupdate', 'play', 'seeked', 'loadedmetadata']) player.removeEventListener(name, apply)
      player.playbackRate = 1
    }
  }, [previewRate, range.start, range.end, previewPath, syncMusic])

  const musicSourceRevision = sourceRequest.current
  // `mix` marks slider/toggle tweaks: they update the running preview live and
  // do not spam undo history or rebuild the composition.
  const changeMusic = (scope: 'project' | 'clip', music: Music | null | undefined, path?: string, mix = false) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return
    if (!mix) recordRapidEdit()
    if (path && music) musicPaths.current.set(musicTrackKey(music.track), path)
    let resolved = music
    if (music && mix) {
      try {
        localStorage.setItem(mixStorageKey(music.track), JSON.stringify({ volume: music.volume, fade: music.fade }))
      } catch { /* storage may be unavailable */ }
    } else if (music) {
      try {
        const saved = localStorage.getItem(mixStorageKey(music.track))
        if (saved) {
          const persisted = JSON.parse(saved) as Partial<Music>
          resolved = {
            ...music,
            volume: typeof persisted.volume === 'number' ? persisted.volume : music.volume,
            fade: typeof persisted.fade === 'boolean' ? persisted.fade : music.fade,
          }
        }
      } catch { /* ignore malformed saved mix */ }
    }
    if (scope === 'project') setProjectMusic(resolved ?? null)
    else if (selectedClip) {
      setClips(items => items.map(clip => clip.id === selectedClip.id ? { ...clip, music: resolved } : clip))
    }
  }
  const changeMusicMix = (scope: 'project' | 'clip', music: Music | null | undefined) => {
    changeMusic(scope, music, undefined, true)
  }
  const importMusic = async (path: string, scope: 'project' | 'clip') => {
    const imported = await invoke<ImportedTrack>('import_music', { path })
    setImportedTracks(current => [imported, ...current.filter(track => track.id !== imported.id)])
    changeMusic(scope, {
      track: { kind: 'file', path: imported.path, name: imported.name },
      volume: DEFAULT_MUSIC_VOLUME,
    }, imported.path)
  }
  importMusicRef.current = importMusic
  const removeImportedMusic = (id: string) => {
    const imported = importedTracks.find(track => track.id === id)
    if (!imported) return
    if (activeMusic?.track.kind === 'file' && activeMusic.track.path === imported.path) {
      setNotice('Remove this music from the project before deleting the imported file.')
      return
    }
    void invoke('remove_imported_music', { id })
      .then(() => setImportedTracks(current => current.filter(track => track.id !== id)))
      .catch(error => setNotice(message(error)))
  }
  const changeBookend = (scope: 'project' | 'clip', end: keyof Bookends, value: Bookend | null | undefined) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return
    recordEdit()
    if (scope === 'project') setProjectBookends(previous => ({ ...previous, [end]: value }))
    else if (selectedClip) {
      setClips(items => items.map(clip => clip.id === selectedClip.id
        ? { ...clip, bookends: { ...clip.bookends, [end]: value } } : clip))
    }
  }
  return {
    musicCacheRevision, importedTracks, musicPlayer, setMusicPlayer, importMusicRef, activeMusic, musicTrack, musicPath,
    canMixPreview, refreshKainoTrack, syncMusic, musicSourceRevision, changeMusic, changeMusicMix, importMusic,
    removeImportedMusic, changeBookend,
  }
}

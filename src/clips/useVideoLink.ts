// Videos opened from a link: downloading them, editing what is ready, swapping in the full file and saving a copy.
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { confirm, save } from '@tauri-apps/plugin-dialog'
import { useEffect, useState, type RefObject } from 'react'
import type { Clip, Range } from '../clip'
import type { Draft, VideoInfo } from '../clip-draft'
import type { EditSnapshot } from '../clip-history'
import { extendReadyFootage } from '../timeline'
import { mapHistory } from './document-store'
import { message, setKeptRanges, setRange, type LinkProgress } from './editor-shared'
import { exportLock, selectBusy, useExportState } from './export-store'
import { fileDialog, importLock, linkImportActive, linkSource, resumeAfterSourceSwap, setLinkProgress, setPendingLinkSource, setPreview, setPreviewPath, setSource, sourceRequest, useSession } from './session-store'
import { momentCache } from './speech-store'
import { setNotice } from './ui-store'

export type VideoLinkContext = {
  draftRef: RefObject<Draft | null>
  loadVideo: (path: string, draft?: Draft, replacementConfirmed?: boolean, importedUrl?: string, seed?: { projectId: string; clips: Clip[]; }, folderPlayback?: boolean) => Promise<boolean>
  video: { current: HTMLVideoElement | null; }
}

export function useVideoLink(context: VideoLinkContext) {
  const { draftRef, loadVideo, video } = context
  const busy = useExportState(selectBusy)
  const loading = useSession(state => state.loading)
  const preview = useSession(state => state.preview)
  const source = useSession(state => state.source)
  const pendingLinkSource = useSession(state => state.pendingLinkSource)
  // Opening a short in Edits holds the export lock too, so the full video is taken up when that ends.
  const handoff = useExportState(state => state.handoff)
  const [swappingLinkSource, setSwappingLinkSource] = useState(false)
  const [cancelingLink, setCancelingLink] = useState(false)
  const [savingLinkedVideo, setSavingLinkedVideo] = useState(false)

  const importVideoLink = async (url: string) => {
    if (exportLock.current || importLock.current || fileDialog.current || linkImportActive.current) return
    if (!isTauri()) {
      setNotice('Open the MiniVidCut desktop app to import a link.')
      return
    }
    linkImportActive.current = true
    const previousDraft = draftRef.current
    let path: string | undefined
    let previewPath: string | undefined
    let openingPreview: Promise<boolean> | undefined
    let receivingProgress = true
    try {
      setNotice('')
      setLinkProgress({ received: 0, total: null })
      const progress = new Channel<LinkProgress>()
      progress.onmessage = progress => {
        if (!receivingProgress) return
        setLinkProgress(current => ({ ...progress, duration: progress.duration ?? current?.duration }))
        if (!progress.preview) return
        const ready = progress.preview
        if (openingPreview && previewPath) {
          const first = previewPath
          void openingPreview.then(opened => {
            if (opened && receivingProgress) setPendingLinkSource({ path: ready, first })
          })
        } else if (!exportLock.current && draftRef.current === previousDraft) {
          previewPath = ready
          openingPreview = loadVideo(ready, undefined, true, url).then(opened => {
            if (opened) linkSource.current = { first: ready, current: ready }
            return opened
          })
        }
      }
      path = await invoke<string>('download_link_video', { url, progress })
      if (await openingPreview && previewPath) {
        setPendingLinkSource({ path, first: previewPath })
        return
      }
      if (draftRef.current !== previousDraft && !await confirm('Replace the video and the edits made during the download?', {
        title: 'Replace video?', kind: 'warning', okLabel: 'Replace video',
      })) return
    } catch (error) {
      await openingPreview
      setNotice(message(error))
    } finally {
      receivingProgress = false
      setLinkProgress(null)
      setCancelingLink(false)
      linkImportActive.current = false
    }
    if (path) await loadVideo(path, undefined, true, url)
  }

  useEffect(() => {
    if (!pendingLinkSource || swappingLinkSource || busy || loading || preview === 'preparing' ||
      exportLock.current || importLock.current) return
    setPendingLinkSource(null)
    const active = linkSource.current
    if (!source || !active || active.first !== pendingLinkSource.first || source.path !== active.current ||
      source.path === pendingLinkSource.path) return
    importLock.current = true
    setSwappingLinkSource(true)
    const previous = source
    const confirmSource = async () => {
      try {
        const next = await invoke<VideoInfo>('advance_linked_video', { path: pendingLinkSource.path, previousPath: previous.path })
        linkSource.current = next.partial ? { ...active, current: next.path } : null
        if (momentCache.current.revision === sourceRequest.current) momentCache.current.revision++
        ++sourceRequest.current
        resumeAfterSourceSwap.current = video.current?.paused === false
        setPreviewPath(next.path)
        setPreview('direct')
        setSource({ ...next, episodeUrl: previous.episodeUrl, episodeProjectId: previous.episodeProjectId })
        const extend = (range: Range, keptRanges: Range[]) => extendReadyFootage(range, keptRanges, previous.duration, next.duration)
        setRange(current => extend(current, []).range)
        setKeptRanges(current => extend({ start: 0, end: 0 }, current).keptRanges)
        const extendHistory = (state: EditSnapshot) => ({ ...state, ...extend(state.range, state.keptRanges) })
        mapHistory(extendHistory)
      } catch (error) {
        setNotice(message(error))
      } finally {
        importLock.current = false
        setSwappingLinkSource(false)
      }
    }
    void confirmSource()
  }, [pendingLinkSource, swappingLinkSource, busy, handoff, loading, preview, source])

  const saveLinkedVideo = async () => {
    if (!source?.linked || source.partial || exportLock.current || importLock.current || fileDialog.current || preview === 'preparing') return
    importLock.current = true
    setSavingLinkedVideo(true)
    try {
      const destination = await save({
        title: 'Download video', defaultPath: source.name,
        filters: [{ name: 'Video file', extensions: [source.path.split('.').at(-1) ?? 'mp4'] }],
      })
      if (!destination) return
      const next = await invoke<VideoInfo>('save_linked_video', { path: source.path, destination })
      if (preview === 'direct') {
        resumeAfterSourceSwap.current = video.current?.paused === false
        setPreviewPath(next.path)
      }
      setSource({ ...next, episodeUrl: source.episodeUrl, episodeProjectId: source.episodeProjectId })
      setNotice('Video saved. The current edit now uses the saved copy.')
    } catch (error) {
      setNotice(message(error))
    } finally {
      setSavingLinkedVideo(false)
      importLock.current = false
    }
  }
  return { cancelingLink, setCancelingLink, savingLinkedVideo, importVideoLink, saveLinkedVideo }
}

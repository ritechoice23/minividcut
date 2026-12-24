// Files dropped on the window: a video opens in Clips, and music or an image goes to its panel.
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useEffect, type RefObject } from 'react'
import type { Clip } from '../clip'
import type { Draft } from '../clip-draft'
import { useApp } from '../app-store'
import { clipDocument, selectSelectedClip } from './document-store'
import { exportLock } from './export-store'
import { setDragging } from './session-store'
import { setNotice, useUi } from './ui-store'

export type FileDropContext = {
  importMusicRef: RefObject<(path: string, scope: "project" | "clip") => Promise<void>>
  loadVideo: (path: string, draft?: Draft, replacementConfirmed?: boolean, importedUrl?: string, seed?: { projectId: string; clips: Clip[]; }, folderPlayback?: boolean) => Promise<boolean>
}

export function useFileDrop(context: FileDropContext) {
  const { importMusicRef, loadVideo } = context
  const panel = useUi(state => state.panel)
  const tab = useApp(state => state.appTab)
  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      // Edits and Record have the window to themselves: a file dropped there must not change the project in Clips.
      if (disposed || exportLock.current || tab === 'edits' || tab === 'record') return
      setDragging(payload.type === 'enter' || payload.type === 'over')
      if (payload.type === 'drop') {
        if (panel === 'music') {
          if (payload.paths.length !== 1) setNotice('Drop one audio file at a time.')
          else void importMusicRef.current(payload.paths[0], selectSelectedClip(clipDocument.getState()) ? 'clip' : 'project')
          return
        }
        if (payload.paths.length !== 1) setNotice('Drop one video at a time.')
        else void loadVideo(payload.paths[0])
      }
    })
    return () => {
      disposed = true
      void listener.then(unlisten => unlisten())
    }
  }, [loadVideo, panel, tab])
}

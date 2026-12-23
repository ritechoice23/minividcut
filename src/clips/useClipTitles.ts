// Clip titles and the speech engine's downloads: asking before a model is downloaded,
// turning automatic titles on and off, and writing a title for a clip.
import { isTauri } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { useEffect } from 'react'
import { agentMessage, agentMeta } from '../agents'
import type { Clip } from '../clip'
import { writeClipTitle } from './clip-titles'
import { AUTO_TITLES_KEY, message, setClips, TITLE_DOWNLOAD_KEY } from './editor-shared'
import { importLock, sourceRequest, useSession } from './session-store'
import { setNotice, useUi } from './ui-store'
import { selectBusy, useClipLocked, useExportState } from './export-store'
import { describedClips, setAutoTitles, setRequestedTitle, setTitleError, setTitleProgress, titledClips, titleJob, useSpeech } from './speech-store'
import { useClipDocument } from './document-store'
import { useApp } from '../app-store'
import { withSpeech } from './speech-queue'
import { refreshCaptionModel, useCaptionsRunning } from './caption-store'
import { useFind } from './find-store'
import { registerClipActions } from './action-registry'

export type ClipTitlesContext = {

}

export function useClipTitles(context: ClipTitlesContext) {
  const momentRunning = useFind(state => state.momentRunning)
  const captionsRunning = useCaptionsRunning()
  const preferences = useApp(state => state.preferences)
  const settingsOpen = useApp(state => state.settingsOpen)
  const clips = useClipDocument(state => state.clips)
  const autoTitles = useSpeech(state => state.autoTitles)
  const titleProgress = useSpeech(state => state.titleProgress)
  const titleError = useSpeech(state => state.titleError)
  const requestedTitle = useSpeech(state => state.requestedTitle)
  const exportOpen = useExportState(state => state.exportOpen)
  const busy = useExportState(selectBusy)
  const clipLocked = useClipLocked()
  const renaming = useUi(state => state.renaming)
  const source = useSession(state => state.source)
  const loading = useSession(state => state.loading)
  // The assistant chosen in Settings → AI also writes titles, so one choice covers all AI work.
  const titleAgent = preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null

  const confirmTitleDownload = async (automatic: boolean, hasTranscript = false, searching = false) => {
    // With an assistant there is no language model to download, only the speech model.
    if (titleAgent && !searching) return confirmSpeechDownload(hasTranscript)
    const model = await refreshCaptionModel()
    const allowed = localStorage.getItem(TITLE_DOWNLOAD_KEY) === 'yes' || autoTitles
    if (allowed && (model.installed || hasTranscript)) return true
    const accepted = await confirm(
      `${searching ? 'Search this transcript on this device?' : 'Generate editable titles on this device?'}${allowed ? '' : ' First use downloads the 229 MB language model and 25 MB runtime.'}${
        model.installed || hasTranscript ? '' : ` Clips without captions also need the ${Math.round(model.bytes / 1_000_000)} MB speech model.`
      }`,
      { title: searching ? 'Find moments with AI' : automatic ? 'Enable automatic clip titles?' : 'Generate a clip title?', okLabel: searching ? 'Search' : automatic ? 'Enable' : 'Generate' },
    )
    if (accepted) localStorage.setItem(TITLE_DOWNLOAD_KEY, 'yes')
    return accepted
  }

  // An installed assistant picks the clips, so only the speech model is needed.
  const confirmSpeechDownload = async (hasTranscript: boolean) => {
    const model = await refreshCaptionModel()
    if (model.installed || hasTranscript) return true
    return confirm(
      `Searching needs the ${Math.round(model.bytes / 1_000_000)} MB speech model to listen to your video. It downloads once and runs on this PC.`,
      { title: 'Download the speech model?', okLabel: 'Download' },
    )
  }

  const toggleAutoTitles = async () => {
    if (autoTitles) {
      setAutoTitles(false)
      localStorage.removeItem(AUTO_TITLES_KEY)
      return
    }
    try {
      if (!await confirmTitleDownload(true)) return
      titledClips.current.clear()
      setTitleError('')
      localStorage.setItem(AUTO_TITLES_KEY, 'on')
      setAutoTitles(true)
    } catch (error) {
      setTitleError(message(error))
    }
  }

  const titleClip = async (clip: Clip) => {
    const sourceRevision = sourceRequest.current
    try {
      if (!await confirmTitleDownload(false, Boolean(clip.captions?.cues.some(cue => cue.text.trim())))) return
      if (sourceRevision !== sourceRequest.current) return
      setTitleError('')
      setRequestedTitle({ id: clip.id, sourceRevision })
    } catch (error) {
      setTitleError(message(error))
    }
  }

  useEffect(() => {
    // Descriptions are written with the titles, and when the export window opens for clips that have none.
    const describing = Boolean(titleAgent) && (autoTitles || exportOpen)
    if (settingsOpen || !source || (!autoTitles && !requestedTitle && !describing) || !isTauri() || loading ||
      titleJob.current || importLock.current || titleError) return
    const revision = sourceRequest.current
    const keyOf = (clip: Clip) => `${revision}:${clip.id}:${clip.start}:${clip.end}`
    const needsTitle = (clip: Clip) => autoTitles && !clip.title && !clip.titleManuallyEdited && clip.id !== renaming &&
      !titledClips.current.has(keyOf(clip))
    const needsDescription = (clip: Clip) => describing && !clip.description && !describedClips.current.has(keyOf(clip))
    const clip = requestedTitle
      ? clips.find(clip => requestedTitle.sourceRevision === revision && clip.id === requestedTitle.id)
      : clips.find(clip => !clipLocked(clip.id) && (needsTitle(clip) || needsDescription(clip)))
    if (requestedTitle) setRequestedTitle(null)
    if (!clip) return
    const key = keyOf(clip)
    const wasRequested = Boolean(requestedTitle)
    const titleWanted = wasRequested || needsTitle(clip)
    titledClips.current.add(key)
    describedClips.current.add(key)
    titleJob.current = true
    const stale = () => revision !== sourceRequest.current ||
      (!wasRequested && !describing && localStorage.getItem(AUTO_TITLES_KEY) !== 'on')
    const generate = async () => {
      const written = await writeClipTitle({ clip, source, titleAgent, preferences, withSpeech, stale, onProgress: setTitleProgress })
      if (written === 'no-speech') {
        if (requestedTitle) setNotice('No speech detected in this clip.')
        return
      }
      if (!written) return
      const { title: finalTitle, description: finalDescription } = written
      // A clip that already has a title only gets its description.
      setClips(items => items.map(item =>
        item.id === clip.id && item.start === clip.start && item.end === clip.end &&
        item.title === clip.title && item.titleManuallyEdited === clip.titleManuallyEdited
        ? {
          ...item,
          ...(titleWanted ? { title: finalTitle, titleManuallyEdited: undefined } : {}),
          ...(finalDescription && !item.description ? { description: finalDescription } : {}),
        } : item))
    }
    void generate().catch(error => {
      const text = titleAgent ? agentMessage(error, agentMeta(titleAgent).name) : message(error)
      if (stale()) return
      if (requestedTitle) {
        setNotice(text)
      } else if (text !== 'This video has no audio track to caption.') {
        setTitleError(`Automatic titles paused. ${text}`)
      }
    }).finally(() => {
      titleJob.current = false
      setTitleProgress('')
      if (!stale()) void refreshCaptionModel().catch(() => {})
    })
  }, [autoTitles, exportOpen, busy, captionsRunning, clips, loading, momentRunning, renaming, requestedTitle, settingsOpen, source, titleError, titleProgress, refreshCaptionModel, titleAgent, preferences.aiModels, preferences.aiThinking])
  registerClipActions({ confirmSpeechDownload, confirmTitleDownload, titleClip, toggleAutoTitles })
  return { confirmTitleDownload, confirmSpeechDownload, toggleAutoTitles, titleClip }
}

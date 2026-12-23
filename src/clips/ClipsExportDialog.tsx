// The export window for Clips, wired to the export and to publishing: which clips go, how
// they come out, where they are saved and which accounts they are posted to.
import { invoke } from '@tauri-apps/api/core'
import type { LucideIcon } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { ExportDialog, type ExportItem } from '../ExportDialog'
import type { Format, Preferences, Quality } from '../preferences'
import type { Section } from '../Settings'
import type { usePublisher } from '../usePublisher'
import { message } from './editor-shared'
import { useSession } from './session-store'
import { setNotice } from './ui-store'
import { selectBusy, setExportChecked, setExportOpen, useExportState } from './export-store'
import { selectSelectedClip, useClipDocument } from './document-store'

export type ClipsExportDialogProps = {
  activeFormat: { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; } | { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; }
  addCaptionsFor: (id: number) => void
  cancelClipExport: (clipId: number) => void
  cancelExport: () => void
  checkedExports: Set<number>
  chooseExportFolder: () => Promise<void>
  draftFormat: Format
  draftQuality: Quality
  exportIsCurrent: boolean
  exportItems: ExportItem[]
  preferences: Preferences
  publisher: ReturnType<typeof usePublisher>
  setFormat: Dispatch<SetStateAction<Format>>
  setQuality: Dispatch<SetStateAction<Quality>>
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  setSettingsSection: Dispatch<SetStateAction<Section | undefined>>
  startExport: () => void
  summary: { saved: number; failed: number; active: number; bytes: number; percent: number; total: number; canceled: number; } | null
}

export function ClipsExportDialog(props: ClipsExportDialogProps) {
  const {
    activeFormat, addCaptionsFor, cancelClipExport, cancelExport, checkedExports, chooseExportFolder, draftFormat,
    draftQuality, exportIsCurrent, exportItems, preferences, publisher, setFormat, setQuality, setSettingsOpen,
    setSettingsSection, startExport, summary,
  } = props
  const selectedClip = useClipDocument(selectSelectedClip)
  const exportOpen = useExportState(state => state.exportOpen)
  const exportFolder = useExportState(state => state.exportFolder)
  const cancelingExport = useExportState(state => state.cancelingExport)
  const busy = useExportState(selectBusy)
  const source = useSession(state => state.source)
  return (
    <ExportDialog open={exportOpen} items={exportItems} checked={checkedExports} aspect={activeFormat.aspect}
      episodeUrl={source?.episodeUrl} episodeProjectId={source?.episodeProjectId}
      selectedId={selectedClip?.id ?? null} format={draftFormat} quality={draftQuality} folder={exportFolder}
      fileNameParts={preferences.fileNameParts} running={busy} canceling={cancelingExport} summary={summary && (busy || exportIsCurrent) ? summary : null}
      publish={{
        configured: publisher.configured, accounts: publisher.accounts, selected: publisher.selectedKeys, onToggleTarget: publisher.toggleTarget,
        hasYouTube: publisher.hasYouTube, hasTikTok: publisher.hasTikTok, destinations: publisher.destinations,
        enabled: publisher.enabled, privacy: publisher.privacy, description: publisher.description, madeForKids: publisher.madeForKids,
        edits: publisher.edits, onEdit: publisher.editClip,
        busy: publisher.busy, counts: publisher.counts, targetCounts: publisher.targetCounts, batchAccounts: publisher.batchAccounts,
        onEnabled: publisher.setEnabled, onPrivacy: publisher.selectPrivacy,
        onDescription: publisher.setDescription, onMadeForKids: publisher.setMadeForKids,
        interrupted: publisher.interrupted, onResume: publisher.resume, onDiscardInterrupted: publisher.discardInterrupted,
        onRetry: publisher.retry, onCancelClip: publisher.cancelClip, onCancelUploads: publisher.cancel, onRetryAll: publisher.retryAll,
        keepCopy: publisher.keepCopy, onKeepCopy: publisher.setKeepCopy, publishOnly: publisher.publishOnly,
        duplicatesOf: publisher.duplicatesOf, checkingDuplicates: publisher.checkingDuplicates, duplicateCheckFailed: publisher.duplicateCheckFailed,
        schedule: {
          when: publisher.when, settings: publisher.settings, taken: publisher.taken, onWhen: publisher.setWhen, onFirstDate: publisher.setFirstDate,
          onPerDay: publisher.changePerDay, onTime: publisher.changeTime, onShuffle: publisher.setShuffle, onShuffleAgain: publisher.shuffleAgain,
        },
        onOpenSettings: () => { setSettingsSection(publisher.youtube.configured ? 'youtube' : publisher.tiktok.configured ? 'tiktok' : 'meta'); setExportOpen(false); setSettingsOpen(true) },
      }}
      onClose={() => setExportOpen(false)}
      onToggle={id => setExportChecked(() => {
        const next = new Set(checkedExports)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })}
      onCheckAll={ids => setExportChecked(new Set(ids))}
      onFormat={setFormat} onQuality={setQuality}
      onChangeFolder={() => void chooseExportFolder()} onExport={startExport} onCancel={cancelExport} onCancelClip={cancelClipExport}
      onShowFolder={() => void invoke('open_export_folder').catch(error => setNotice(message(error)))}
      onAddCaptions={addCaptionsFor} />
  )
}

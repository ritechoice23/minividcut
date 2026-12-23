// The export window for Clips, wired to the export and to publishing: which clips go, how
// they come out, where they are saved and which accounts they are posted to.
import { invoke } from '@tauri-apps/api/core'
import type { LucideIcon } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import type { Clip } from '../clip'
import type { VideoInfo } from '../clip-draft'
import type { Duplicate, Footage, PlannedClip } from '../duplicates'
import { ExportDialog, type ExportItem } from '../ExportDialog'
import type { MetaAccount } from '../meta'
import type { Destination, Format, Preferences, Privacy, Quality } from '../preferences'
import type { ClipEdit, ClipPublishInfo, PublishBatch } from '../publish'
import type { ScheduleSettings } from '../schedule'
import type { Section } from '../Settings'
import type { TikTokAccount } from '../tiktok'
import type { PublishAccount, usePublisher } from '../usePublisher'
import type { YouTubeChannel } from '../youtube'
import { message } from './editor-shared'

export type ClipsExportDialogProps = {
  activeFormat: { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; } | { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; }
  addCaptionsFor: (id: number) => void
  busy: boolean
  cancelClipExport: (clipId: number) => void
  cancelExport: () => void
  cancelingExport: boolean
  checkedExports: Set<number>
  chooseExportFolder: () => Promise<void>
  draftFormat: Format
  draftQuality: Quality
  exportFolder: string
  exportIsCurrent: boolean
  exportItems: ExportItem[]
  exportOpen: boolean
  preferences: Preferences
  publisher: ReturnType<typeof usePublisher>
  selectedClip: Clip | undefined
  setExportChecked: Dispatch<SetStateAction<Set<number> | null>>
  setExportOpen: Dispatch<SetStateAction<boolean>>
  setFormat: Dispatch<SetStateAction<Format>>
  setNotice: Dispatch<SetStateAction<string>>
  setQuality: Dispatch<SetStateAction<Quality>>
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  setSettingsSection: Dispatch<SetStateAction<Section | undefined>>
  source: VideoInfo | null
  startExport: () => void
  summary: { saved: number; failed: number; active: number; bytes: number; percent: number; total: number; canceled: number; } | null
}

export function ClipsExportDialog(props: ClipsExportDialogProps) {
  const {
    activeFormat, addCaptionsFor, busy, cancelClipExport, cancelExport, cancelingExport, checkedExports,
    chooseExportFolder, draftFormat, draftQuality, exportFolder, exportIsCurrent, exportItems, exportOpen, preferences,
    publisher, selectedClip, setExportChecked, setExportOpen, setFormat, setNotice, setQuality, setSettingsOpen,
    setSettingsSection, source, startExport, summary,
  } = props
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

// // The Design panel: text, image and shape layers on the clip or on every clip.
import type { Dispatch, SetStateAction } from 'react'
import type { Clip } from '../clip'
import { reorderDesignLayer, type DesignImage, type DesignLayer } from '../design-layers'
import { DesignMenu, type DesignEntry, type ProjectLayerEntry } from '../DesignMenu'
import { setSelectedDesignId } from './editor-shared'
import { closePanel } from './timeline-actions'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useDisabled } from './derived'
import { clipActions } from './action-registry'

export type ClipsDesignPanelProps = {
  addDesignKey: string
  addSharedDesign: boolean
  changeDesign: (entry: DesignEntry, next: DesignLayer) => void
  copyTextDesign: (entry: DesignEntry) => void
  designEntries: DesignEntry[]
  designImages: { images: Map<string, ImageBitmap>; missing: Set<string>; }
  importImageDesign: (file: File, replacing?: DesignImage) => Promise<void>
  jumpToDesign: ({ scope, clipId, layer }: ProjectLayerEntry) => void
  musicSourceRevision: number
  projectDesignEntries: ProjectLayerEntry[]
  selectedLayerId: string | null
  setSharedAddTarget: Dispatch<SetStateAction<string | null>>
  shareDesign: (entry: DesignEntry) => void
  updateDesign: (scope: DesignEntry["scope"], clipId: number | null, change: (items: DesignLayer[]) => DesignLayer[], typing?: string) => boolean
}

export function ClipsDesignPanel(props: ClipsDesignPanelProps) {
  const {
    addDesignKey, addSharedDesign, changeDesign, copyTextDesign, designEntries, designImages, importImageDesign,
    jumpToDesign, musicSourceRevision, projectDesignEntries, selectedLayerId, setSharedAddTarget, shareDesign,
    updateDesign,
  } = props
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const busy = useExportState(selectBusy)
  const disabled = useDisabled()
  const { addDesign } = clipActions
  return (
    <DesignMenu key={musicSourceRevision} open={panel === 'design'} onClose={() => closePanel('design')} disabled={disabled || busy}
      shared={addSharedDesign} localLabel={selectedClip ? 'This clip' : 'Current range'}
      layers={designEntries} projectEntries={projectDesignEntries} selectedId={selectedLayerId} missing={designImages.missing}
      onScope={() => setSharedAddTarget(addSharedDesign ? null : addDesignKey)}
      onSelect={setSelectedDesignId} onJump={jumpToDesign} onAdd={addDesign} onImport={importImageDesign} onChange={changeDesign}
      onRemove={entry => updateDesign(entry.scope, selectedId, layers => layers.filter(layer => layer.id !== entry.layer.id))}
      onReorder={(entry, offset) => updateDesign(entry.scope, selectedId, layers => reorderDesignLayer(layers, entry.layer.id, offset))}
      onCopyText={copyTextDesign} onShare={shareDesign} hasClips={clips.length > 0} />
  )
}

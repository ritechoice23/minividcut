// // The Design panel: text, image and shape layers on the clip or on every clip.
import { reorderDesignLayer } from '../design-layers'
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
  designEntries: DesignEntry[]
  designImages: { images: Map<string, ImageBitmap>; missing: Set<string>; }
  musicSourceRevision: number
  projectDesignEntries: ProjectLayerEntry[]
  selectedLayerId: string | null
}

export function ClipsDesignPanel(props: ClipsDesignPanelProps) {
  const {
    addDesignKey, addSharedDesign, designEntries, designImages, musicSourceRevision, projectDesignEntries,
    selectedLayerId,
  } = props
  const {
    addDesign, changeDesign, copyTextDesign, importImageDesign, jumpToDesign, setSharedAddTarget, shareDesign,
    updateDesign,
  } = clipActions
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const busy = useExportState(selectBusy)
  const disabled = useDisabled()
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

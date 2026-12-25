import type { Dispatch, SetStateAction } from 'react'
import { ArrowUpFromLine, CheckCheck, ChevronDown, Plus, X } from 'lucide-react'
import type { EditDocument, EditMeta } from '../edit-doc.ts'
import type { editCapabilities } from '../edit-capabilities.ts'
import { exportButton, type ExportStage } from '../export-state'
import { ProjectTitle } from '../ProjectTitle'

/** The edit's name in the middle of the title bar, with the switcher to open, delete or start another. */
export function EditCrumbs({ doc, list, locked, onRename, switcher, setSwitcher, confirmDelete, setConfirmDelete, onDelete, onOpen, onNew }: {
  doc: EditDocument | null
  list: EditMeta[]
  /** True while a preview is open, when the name cannot change. */
  locked: boolean
  onRename: (name: string) => void
  switcher: boolean
  setSwitcher: Dispatch<SetStateAction<boolean>>
  confirmDelete: string | null
  setConfirmDelete: (id: string | null) => void
  onDelete: (id: string) => void
  onOpen: (id: string) => void
  onNew: () => void
}) {
  return <div className="edit-crumbs">
    {doc && <>
      <ProjectTitle name={doc.name} disabled={locked} renameSignal={0} onRename={onRename} />
      <button type="button" className="edit-crumb-pick" aria-label="Switch edit" aria-haspopup="menu"
        aria-expanded={switcher} onClick={() => setSwitcher(open => !open)}><ChevronDown size={14} aria-hidden="true" /></button>
    </>}
    {switcher && <div className="edit-switcher" role="menu" onMouseLeave={() => setSwitcher(false)}>
      {list.map(meta => <div key={meta.id} className={`edit-switcher-row${doc?.id === meta.id ? ' on' : ''}`}>
        {confirmDelete === meta.id
          ? <><span>Delete “{meta.name}”?</span>
            <button type="button" className="text-button" onClick={() => onDelete(meta.id)}>Delete</button>
            <button type="button" className="text-button" onClick={() => setConfirmDelete(null)}>Keep</button></>
          : <><button type="button" role="menuitem" onClick={() => { setSwitcher(false); if (doc?.id !== meta.id) onOpen(meta.id) }}>{meta.name}</button>
            <button type="button" className="edit-tab-close" aria-label={`Delete ${meta.name}`} title="Delete this edit"
              onClick={() => setConfirmDelete(meta.id)}><X size={12} aria-hidden="true" /></button></>}
      </div>)}
      <button type="button" className="edit-switcher-new" onClick={() => { setSwitcher(false); onNew() }}>
        <Plus size={13} aria-hidden="true" /> New edit</button>
    </div>}
  </div>
}

/** Whether the open edit is saved, with a retry when saving failed. */
export function EditSaveState({ doc, saveState, onRetry }: { doc: EditDocument | null; saveState: string; onRetry: () => void }) {
  return <>
    {doc && saveState && (saveState === 'Retry save'
      ? <button className="text-button" onClick={onRetry}>Retry save</button>
      : <small className="edit-saved"><CheckCheck size={16} aria-hidden="true" /> {saveState}</small>)}
    {doc && <span className="edit-head-bar" aria-hidden="true" />}
  </>
}

/** Export, after the settings gear: opens the export window, and shows how making or posting a video is going. */
export function ExportButton({ exporting, posting, able, idle, onExport }: {
  exporting: ExportStage | null
  /** How far the uploads are, or nothing when there are none. */
  posting: number | null
  able: ReturnType<typeof editCapabilities>
  /** Why there is nothing to export now; empty when there is. */
  idle: string
  onExport: () => void
}) {
  const state = exportButton(exporting, posting)
  return <button type="button" className={'button primary small edit-export' + (state.busy ? ' running' : '')}
    title={able.renderer.why || (exporting === null && idle) || undefined} disabled={(!!idle && exporting === null) || !able.renderer.on}
    onClick={onExport}><ArrowUpFromLine size={16} aria-hidden="true" /> {state.label}
    {state.fill !== null && <i className="edit-export-fill" role="progressbar" aria-label="Progress"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.fill} style={{ width: state.fill + '%' }} />}
    {state.fill === null && exporting !== null && <i className="edit-export-fill indeterminate" role="progressbar" aria-label="Export progress" style={{ width: '100%' }} />}</button>
}

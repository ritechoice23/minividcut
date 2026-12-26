/** The bars above and below the Clips timeline. */
import { MOD } from '../shared/keys.ts'
import type { CSSProperties, ReactNode } from 'react'
import { Ellipsis, Plus, Redo2, RotateCcw, ScissorsLineDashed, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Choice } from '../ui/controls'
import { ClipActions } from '../ClipActions'
import { ActivityPanel } from '../ActivityPanel'
import type { ActivityJob } from '../ActivityPanel'
import { activeTime } from '../editor-store'
import { clipDuration, stamp } from '../clip'
import type { Range } from '../clip'
import { MAX_TIMELINE_ZOOM, ZOOM_STEPS } from '../timeline'
import { documentSetters, useClipDocument } from './document-store'
import { TimeField } from './TimeField'

export type TimelineToolbarProps = {
  /** What the bar says while a linked video is still downloading, if anything. */
  loadingNote: string | null
  onUndo: () => void
  onRedo: () => void
  canTrim: boolean
  onTrim: () => void
  trimDisabled: boolean
  /** The In–Out length on the timeline, or '' when there is no valid range. */
  rangeLength: string
  editBoundary: (side: keyof Range, value: number) => boolean
  onResetRange: () => void
  /** The selected clip is being exported, so the range can only start a new clip. */
  selectedLocked: boolean
  addDisabled: boolean
  onAddClip: () => void
  disabled: boolean
  zoom: number
  onZoom: (zoom: number) => void
  menuOpen: boolean
  onMenu: () => void
  onCloseMenu: () => void
  onResetTimeline: () => void
}

export function TimelineToolbar(props: TimelineToolbarProps) {
  const range = useClipDocument(state => state.range)
  const canUndo = useClipDocument(state => state.past.length > 0)
  const canRedo = useClipDocument(state => state.future.length > 0)
  const { zoom, disabled, trimDisabled } = props
  const zoomLevel = Math.max(0, ZOOM_STEPS.findIndex(step => step >= zoom - 0.0001))
  return <div className="timeline-heading">
    {props.loadingNote !== null && <span className="timeline-loading-range">{props.loadingNote}</span>}
    <button className="icon-button compact boxed" title={`Undo (${MOD} Z)`} aria-label="Undo" disabled={!canUndo} onClick={props.onUndo}><Undo2 size={15} /></button>
    <button className="icon-button compact boxed" title={`Redo (${MOD} Shift Z)`} aria-label="Redo" disabled={!canRedo} onClick={props.onRedo}><Redo2 size={15} /></button>
    <span className="divider" />
    <button className="button outline small trim-section" disabled={!props.canTrim}
      title="Remove the In–Out selection from the video and close the gap" onClick={props.onTrim}><ScissorsLineDashed size={14} /> Delete range</button>
    <div className="trim-bar" role="group" aria-label="Trim range">
      <TimeField label="In" value={range.start} disabled={trimDisabled} onChange={value => props.editBoundary('start', value)} onMark={() => props.editBoundary('start', activeTime())} />
      <TimeField label="Out" value={range.end} disabled={trimDisabled} onChange={value => props.editBoundary('end', value)} onMark={() => props.editBoundary('end', activeTime())} />
      <span className="range-duration">{props.rangeLength}</span>
      <button className="icon-button compact" title="Reset trim range" aria-label="Reset trim range" onClick={props.onResetRange} disabled={trimDisabled}><RotateCcw size={14} /></button>
      <button className="button outline small" disabled={!props.selectedLocked && props.addDisabled}
        title={props.selectedLocked ? 'New clip' : 'Add clip (Enter)'}
        onClick={props.selectedLocked ? props.onResetRange : props.onAddClip}><Plus size={14} /> {props.selectedLocked ? 'New clip' : 'Add clip'}</button>
    </div>
    <div className="timeline-zoom" role="group" aria-label="Timeline zoom">
      <button className="icon-button compact" aria-label="Zoom out timeline" title={`Zoom out (${MOD} -)`}
        disabled={disabled || zoom === 1} onClick={() => props.onZoom(zoom / 2)}><ZoomOut size={15} /></button>
      <input type="range" className="slim-range" style={{ '--fill': zoomLevel / (ZOOM_STEPS.length - 1) } as CSSProperties} aria-label="Timeline zoom" min={0} max={ZOOM_STEPS.length - 1} step={1} value={zoomLevel} disabled={disabled}
        onChange={event => props.onZoom(ZOOM_STEPS[event.target.valueAsNumber])} />
      <button className="icon-button compact" aria-label="Zoom in timeline" title={`Zoom in (${MOD} +)`}
        disabled={disabled || zoom === MAX_TIMELINE_ZOOM} onClick={() => props.onZoom(zoom * 2)}><ZoomIn size={15} /></button>
      <button className="button outline small" aria-label="Fit entire timeline" title={`Fit entire timeline (${MOD} 0)`}
        disabled={disabled || zoom === 1} onClick={() => props.onZoom(1)}>Fit</button>
      <button type="button" className="icon-button compact boxed" title="Timeline actions" aria-label="Timeline actions"
        aria-expanded={props.menuOpen} aria-controls={props.menuOpen ? 'timeline-toolbar-actions' : undefined}
        disabled={disabled} onClick={props.onMenu}><Ellipsis size={17} /></button>
      {props.menuOpen && <ClipActions id="timeline-toolbar-actions" label="Timeline actions" onClose={props.onCloseMenu}>
        <button type="button" title="Rewind, fit the whole video, and reset In and Out" onClick={() => {
          props.onCloseMenu()
          props.onResetTimeline()
        }}><RotateCcw size={14} /> Reset timeline</button>
      </ClipActions>}
    </div>
  </div>
}

/** Steps through sections marked by Split by Time. Shows only while there are some. */
export function SectionReview({ disabled, onReview }: { disabled: boolean; onReview: (sections: Range[], index: number) => void }) {
  const sections = useClipDocument(state => state.sections)
  const reviewIndex = useClipDocument(state => state.reviewIndex)
  if (!sections.length) return null
  return <div className="section-review" role="group" aria-label="Review marked sections">
    <button className="button outline small" disabled={disabled || reviewIndex === 0} onClick={() => onReview(sections, reviewIndex === null ? sections.length - 1 : reviewIndex - 1)}>Previous</button>
    <Choice inline label="Marked section" value={reviewIndex === null ? -1 : reviewIndex} disabled={disabled}
      options={[...(reviewIndex === null ? [{ value: -1, label: `Review ${sections.length} sections` }] : []),
        ...sections.map((section, index) => ({ value: index, label: `Section ${index + 1} of ${sections.length} · ${stamp(section.start)}` }))]}
      onChange={index => onReview(sections, index)} />
    <button className="button outline small" disabled={disabled || reviewIndex === sections.length - 1} onClick={() => onReview(sections, reviewIndex === null ? 0 : reviewIndex + 1)}>Next</button>
    <button className="text-button" disabled={disabled} onClick={() => { documentSetters.setSections([]); documentSetters.setReviewIndex(null) }}>Clear marks</button>
  </div>
}

export type TimelineStatusProps = {
  hint: ReactNode | null
  onDismissHint: () => void
  notice: string
  onDismissNotice: () => void
  active: boolean
  status: string
  /** Export progress: undefined while it has no percentage yet; null hides the bar. */
  progress: number | undefined | null
  onUndo: (() => void) | null
  onRedo: (() => void) | null
  jobs: ActivityJob[]
}

export function TimelineStatus(props: TimelineStatusProps) {
  return <footer className="timeline-status">
    {props.hint !== null && <div className="editor-guidance">
      <p id="editor-guidance">{props.hint}</p>
      <button className="icon-button compact" aria-label="Dismiss editing hint" onClick={props.onDismissHint}><X size={13} /></button>
    </div>}
    {props.notice && <div className="status-notice">
      <span aria-hidden="true" className="status-dot error" />
      <span role="alert">{props.notice}</span>
      <button className="icon-button compact" aria-label="Dismiss message" onClick={props.onDismissNotice}><X size={13} /></button>
    </div>}
    <div className="status-row">
      <span aria-hidden="true" className={`status-dot${props.active ? ' active' : ''}`} />
      <span className="status-text" role="status" title={props.status}>{props.status}</span>
      {props.progress !== null && <progress className="activity-progress status-progress" aria-label="Export progress in timeline" max={100}
        value={props.progress} />}
      {props.onRedo && <button type="button" className="status-action" onClick={props.onRedo}>Redo <kbd>{MOD} Shift Z</kbd></button>}
      {props.onUndo && <button type="button" className="status-action" onClick={props.onUndo}>Undo <kbd>{MOD} Z</kbd></button>}
      <ActivityPanel jobs={props.jobs} />
    </div>
  </footer>
}

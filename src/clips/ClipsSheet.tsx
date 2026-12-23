/** The Clips panel: the list of clips, its actions menu, clip review and the export buttons. */
import { ArrowDownToLine, ChevronLeft, ChevronRight, Ellipsis, ListChecks, Play, Scissors, Sparkles, Trash2 } from 'lucide-react'
import { ClipActions } from '../ClipActions'
import { ClipRow } from '../ClipRow'
import type { ClipRowActions, ClipRowProps } from '../ClipRow'
import { effectiveBookends } from '../bookends'
import { clipDuration, MAX_CLIPS } from '../clip'
import type { Clip } from '../clip'
import { REVIEW_OPTIONS } from '../clip-review'
import type { ClipReviewStatus } from '../clip-review'
import { designVisible } from '../design-layers'
import { effectiveMusic } from '../music'
import { useClipDocument } from './document-store'

/** How one row looks: set by the export running now, if it includes the clip. */
export type RowLook = Pick<ClipRowProps, 'locked' | 'state' | 'aspect' | 'fit' | 'objectPosition'>

export type ClipsSheetProps = {
  disabled: boolean
  busy: boolean
  clipName: (clip: Clip) => string
  canPreview: boolean
  totalSeconds: number
  onFind: () => void
  menuOpen: boolean
  onMenu: () => void
  onCloseMenu: () => void
  onPreviewClip: (clip: Clip) => void
  onPlayAll: () => void
  clearDisabled: boolean
  onClearAll: () => void
  review: {
    open: boolean
    onToggle: () => void
    index: number
    onGoTo: (index: number) => void
    onMark: (status: ClipReviewStatus) => void
    keptCount: number
    onExportKept: () => void
  }
  /** A linked video that has fully arrived can be saved to disk. */
  download: { shown: boolean; disabled: boolean; saving: boolean; onDownload: () => void }
  /** Explains that only part of a linked video is here yet, or null. */
  partialNote: string | null
  titles: { note: string; canRetry: boolean; onRetry: () => void }
  /** The clips on screen: the saved ones, after a temporary single-export row while that runs. */
  displayed: Clip[]
  rowLook: (clip: Clip) => RowLook
  thumbnails: Record<number, string>
  renaming: number | null
  menuFor: number | null
  canUpdate: boolean
  canRemove: (clip: Clip) => boolean
  actions: ClipRowActions
  onOpenExport: () => void
}

export function ClipsSheet(props: ClipsSheetProps) {
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const projectMusic = useClipDocument(state => state.projectMusic)
  const projectBookends = useClipDocument(state => state.projectBookends)
  const sharedDesign = useClipDocument(state => state.sharedDesign)
  const { disabled, busy, review, clipName } = props
  const reviewClip = clips[review.index]
  const reviewing = review.open && reviewClip
  return <section className="sheet left clips-sheet" id="clips-panel" aria-labelledby="clips-title">
    <header className="sheet-head">
      <div><h2 id="clips-title" className="display-title">Clips</h2>
        <p>{clips.length ? `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'} · ${clipDuration(props.totalSeconds)} total` : 'Nothing cut yet'}</p></div>
      <button className="button outline small" disabled={disabled} onClick={props.onFind}><Sparkles size={14} /> {clips.length ? 'Find more' : 'Find clips'}</button>
      <button type="button" className="icon-button compact boxed" title="Clips actions" aria-label="Clips actions"
        aria-expanded={props.menuOpen} aria-controls={props.menuOpen ? 'clips-toolbar-actions' : undefined}
        disabled={disabled} onClick={props.onMenu}><Ellipsis size={17} /></button>
      {props.menuOpen && <ClipActions id="clips-toolbar-actions" label="Clips actions" onClose={props.onCloseMenu}>
        <button type="button" disabled={selectedId === null || !props.canPreview} onClick={() => {
          props.onCloseMenu()
          const selected = clips.find(clip => clip.id === selectedId)
          if (selected) props.onPreviewClip(selected)
        }}><Play size={14} /> Play selected clip</button>
        <button type="button" disabled={!clips.length || !props.canPreview} onClick={() => {
          props.onCloseMenu()
          props.onPlayAll()
        }}><Play size={14} /> Play all clips</button>
        <button type="button" className="danger" disabled={props.clearDisabled} onClick={props.onClearAll}>
          <Trash2 size={14} /> Clear all clips
        </button>
      </ClipActions>}
    </header>
    {reviewing && <section className="clip-review-controls" id="clip-review-controls" aria-label="Clip review"
        onKeyDown={event => {
          const option = REVIEW_OPTIONS.find(option => option.key === event.key)
          if (!option || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
          event.preventDefault()
          event.stopPropagation()
          review.onMark(option.value)
        }}>
        <div className="clip-review-navigation">
          <button type="button" className="icon-button compact" aria-label="Previous clip to review"
            disabled={disabled || busy || review.index === 0} onClick={() => review.onGoTo(review.index - 1)}><ChevronLeft size={16} /></button>
          <span role="status" title={clipName(reviewClip)}>{review.index + 1}/{clips.length} · {clipName(reviewClip)}</span>
          <button type="button" className="icon-button compact" aria-label="Next clip to review"
            disabled={disabled || busy || review.index === clips.length - 1} onClick={() => review.onGoTo(review.index + 1)}><ChevronRight size={16} /></button>
          <button type="button" className="icon-button compact" aria-label="Preview clip under review"
            disabled={disabled || !props.canPreview} onClick={() => props.onPreviewClip(reviewClip)}><Play size={14} /></button>
        </div>
        <div className="clip-review-decisions">{REVIEW_OPTIONS.map(option =>
          <button type="button" key={option.value} className="button outline small" title={`${option.label} (${option.key})`}
            aria-keyshortcuts={option.key} aria-pressed={reviewClip.reviewStatus === option.value}
            disabled={disabled || busy} onClick={() => review.onMark(option.value)}>{option.label}</button>)}</div>
      </section>}
    {props.download.shown && <button type="button" className="button outline small"
      disabled={props.download.disabled} onClick={props.download.onDownload}>
      <ArrowDownToLine size={14} /> {props.download.saving ? 'Saving video…' : 'Download video'}
    </button>}
    {props.partialNote !== null && <div className="sheet-status" role="status">{props.partialNote}</div>}
    {props.titles.note && <div className="sheet-status" role="status">{props.titles.note}
      {props.titles.canRetry && <button className="link-button" onClick={props.titles.onRetry}>Retry</button>}
    </div>}
    {props.displayed.length === 0 ? <div className="empty-queue"><Scissors size={20} strokeWidth={1.5} /><span>No clips yet</span>
      <p>Find clips with AI, or mark In and Out on the timeline and press Add clip.</p></div> :
      <ol className="clip-list">{props.displayed.map((clip, index) => {
        const ends = effectiveBookends(projectBookends, clip.bookends)
        return <ClipRow key={clip.id} clip={clip} position={index} savedIndex={clips.indexOf(clip)}
          title={clip.title ?? `Clip ${String(index + 1).padStart(2, '0')}`}
          selected={clip.id === selectedId} editing={props.renaming === clip.id}
          disabled={disabled} busy={busy} reorderable={clips.length > 1}
          {...props.rowLook(clip)}
          thumbnail={props.thumbnails[clip.start]}
          hasMusic={Boolean(effectiveMusic(projectMusic, clip.music))}
          hasDesign={sharedDesign.some(designVisible) || Boolean(clip.design?.some(designVisible))}
          hasBookends={Boolean(ends.intro || ends.outro)}
          needsCaptions={!clip.captions?.cues.some(cue => cue.text.trim())}
          menuOpen={props.menuFor === clip.id}
          canUpdate={props.canUpdate}
          canDuplicate={!busy && clips.length < MAX_CLIPS}
          canRemove={props.canRemove(clip)}
          actions={props.actions} />
      })}</ol>}
    <footer className="sheet-foot">
      {clips.length > 0 && <button type="button" className="button outline small" aria-expanded={review.open}
        aria-controls={review.open ? 'clip-review-controls' : undefined} disabled={disabled || busy} onClick={review.onToggle}>
        <ListChecks size={14} /> {review.open ? 'Exit review' : 'Review clips'}</button>}
      {reviewing
        ? <button type="button" className="button primary small" disabled={disabled || busy || !review.keptCount}
          onClick={review.onExportKept}>Export kept ({review.keptCount})</button>
        : <button type="button" className="button outline small" disabled={disabled} onClick={props.onOpenExport}>
          {clips.length ? `Export all ${clips.length}` : 'Export'} <ChevronRight size={14} />
        </button>}
    </footer>
  </section>
}

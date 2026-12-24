/** The Frame panel: output shape, fill or fit, where the picture sits, clip speed and preview guides. */
import { LoaderCircle, Monitor, Move, ScanFace, Smartphone, X } from 'lucide-react'
import { Choice } from '../ui/controls'
import { PercentInput } from '../PercentInput'
import { ClipSpeedField } from '../ClipSpeedField'
import { CENTER_OUTCOME } from '../editor-guidance'
import { GUIDES, GUIDE_LABELS, type Guide } from '../edit-guides'
import { CENTER } from '../framing'
import type { FramePosition, Framing } from '../framing'
import type { Clip } from '../clip'
import type { Format } from '../preferences'
import { documentSetters } from './document-store'

export type FramePanelProps = {
  onClose: () => void
  format: Format
  /** The framing on screen: the running export's while the selected clip is locked. */
  framing: Framing
  onFormat: (format: Format) => void
  /** The selected clip is being exported, so its frame cannot change. */
  locked: boolean
  /** The picture is larger than the frame along this axis, so it can move; null when it fits exactly. */
  axis: 'x' | 'y' | null
  canPosition: boolean
  position: FramePosition
  onPosition: (position: FramePosition) => void
  findingSpeaker: boolean
  onCenterOnSpeaker: () => void
  selectedClip: Clip | undefined
  joinedPreview: boolean
  onSpeed: (rate: number) => void
  guide: Guide
  onGuide: (guide: Guide) => void
  /** For example "9:16 · 1080 × 1920". */
  sizeLabel: string
}

export function FramePanel(props: FramePanelProps) {
  const { format, framing, locked, axis, position } = props
  return <section className="sheet right frame-sheet" id="frame-panel" aria-labelledby="frame-title" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); props.onClose() }
  }}>
    <header className="sheet-head">
      <div><h2 id="frame-title" className="display-title">Frame</h2><p>Shape and framing for every exported clip</p></div>
      <button className="icon-button compact" aria-label="Close frame" onClick={props.onClose}><X size={16} /></button>
    </header>
    <div className="sheet-body">
      <div className="field-label">Format</div>
      <div className="seg wide" role="group" aria-label="Output format">
        <button aria-pressed={format === 'portrait'} disabled={locked} onClick={() => props.onFormat('portrait')}><Smartphone size={14} /> Vertical 9:16</button>
        <button aria-pressed={format === 'landscape'} disabled={locked} onClick={() => props.onFormat('landscape')}><Monitor size={14} /> Landscape 16:9</button>
      </div>
      <div className="field-label">Framing</div>
      <div className="choices">
        <button className="choice" role="radio" aria-checked={framing === 'fill'} disabled={locked} onClick={() => documentSetters.setFraming('fill')}>
          <b>Fill</b><small>Crop the picture to fill the whole frame</small></button>
        <button className="choice" role="radio" aria-checked={framing === 'fit'} disabled={locked} onClick={() => documentSetters.setFraming('fit')}>
          <b>Fit</b><small>Keep the whole picture, with bars around it</small></button>
      </div>
      <div className="field-label">Position</div>
      {props.canPosition && axis ? <>
        <label className="field-row"><span>{axis === 'x' ? 'Left ↔ right' : 'Top ↕ bottom'}</span>
          <PercentInput min={0} max={100} step={1} value={Math.round(position[axis])}
            label={axis === 'x' ? 'Horizontal frame position' : 'Vertical frame position'}
            onCommit={value => props.onPosition({ ...position, [axis]: value })} /></label>
        <div className="sheet-actions frame-actions">
        <button className="button outline small" onClick={() => props.onPosition(CENTER)}><Move size={14} /> Center picture</button>
        <button className="button outline small" aria-describedby="center-speaker-outcome" disabled={props.findingSpeaker} onClick={props.onCenterOnSpeaker}>
          {props.findingSpeaker ? <LoaderCircle size={14} className="spin" /> : <ScanFace size={14} />} Center on speaker</button>
        </div>
        <p className="sheet-note" id="center-speaker-outcome">{CENTER_OUTCOME} You can also drag the picture in the preview.</p>
      </> : <p className="sheet-note">The whole picture already fits this frame, so there is nothing to move.</p>}
      {props.selectedClip && <ClipSpeedField clip={props.selectedClip} disabled={locked} joinedPreview={props.joinedPreview} onChange={props.onSpeed} />}
      <div className="field-label">Picture guides</div>
      <Choice bare label="Picture guides" value={props.guide} options={GUIDES.map(value => ({ value, label: GUIDE_LABELS[value] }))} onChange={value => props.onGuide(value as Guide)} />
      <p className="sheet-note">Guides show on the preview only. They are never in an exported clip.</p>
      <p className="sheet-note mono">{props.sizeLabel}</p>
    </div>
  </section>
}

/** The Captions panel: edit the cues of the clip or range, import or save caption files, and style them. */
import type { ComponentProps } from 'react'
import { Copy, Ellipsis, FileDown, FileUp, SlidersHorizontal, Subtitles, X } from 'lucide-react'
import { CaptionEditor, CaptionStylePanel } from '../CaptionEditor'
import { PercentInput } from '../PercentInput'
import { activeLook, applyLook, CAPTION_LOOKS } from '../caption-looks'
import { Menu } from '../ui/controls'
import type { CaptionStyle } from '../captions'
import type { Format } from '../preferences'

export type CaptionTab = 'captions' | 'style'

export type CaptionsSheetProps = {
  label: string
  onClose: () => void
  /** Why the editor is hidden: no video, a locked clip, or no clip or range. Null shows the editor. */
  emptyReason: string | null
  tab: CaptionTab
  onTab: (tab: CaptionTab) => void
  /** Changes whenever the clip or range being captioned changes, so editors start fresh. */
  editorKey: string
  editor: ComponentProps<typeof CaptionEditor>
  /** Caption files can be read and written only in the desktop app. */
  canUseFiles: boolean
  busy: boolean
  /** A clip is selected, so imported times can start at the clip. */
  clipSelected: boolean
  onImport: (mode: 'clip' | 'video') => void
  onSave: (format: 'srt' | 'vtt' | 'ass') => void
  format: Format
  canApplyStyle: boolean
  onStyle: (style: CaptionStyle) => void
  onApplyStyle: (style: CaptionStyle) => boolean
  clipCount: number
}

export function CaptionsSheet(props: CaptionsSheetProps) {
  const { editor, tab, onTab, onStyle } = props
  const track = editor.track
  const style = track?.style
  const written = Boolean(track?.cues.length)
  const currentLook = style ? activeLook(style) : undefined
  const scale = Math.round((style?.scale ?? (style?.size === 'small' ? 0.81 : style?.size === 'large' ? 1.25 : 1)) * 100)
  return <section className="sheet right captions-sheet" id="captions-panel" aria-labelledby="captions-title" onKeyDown={event => {
    if (event.key === 'Escape' && !(event.target instanceof Element && event.target.closest('input, select, textarea'))) { event.stopPropagation(); props.onClose() }
  }}>
    <header className="sheet-head">
      <div><h2 id="captions-title" className="display-title">Captions</h2><p title={props.label}>For “{props.label}”</p></div>
      <button className="icon-button compact" aria-label="Close captions" onClick={props.onClose}><X size={16} /></button>
    </header>
    {props.emptyReason === null ? <>
      <div className="seg wide caption-tabs" role="tablist" aria-label="Captions view">
        <button type="button" role="tab" aria-selected={tab === 'captions'} aria-pressed={tab === 'captions'} onClick={() => onTab('captions')}><Subtitles size={13} /> Captions</button>
        <button type="button" role="tab" aria-selected={tab === 'style'} aria-pressed={tab === 'style'} onClick={() => onTab('style')}><SlidersHorizontal size={13} /> Style</button>
      </div>
      <div className="sheet-body">
        {tab === 'captions' && <CaptionEditor key={props.editorKey} {...editor} tools={written && props.canUseFiles && !props.busy && <Menu label="Import or save captions" className="icon-button compact" items={[
          { label: 'Import captions…', detail: props.clipSelected ? 'Times start at the beginning of this clip' : 'Times are seconds into the video', icon: <FileUp size={15} />, run: () => props.onImport(props.clipSelected ? 'clip' : 'video') },
          ...props.clipSelected ? [{ label: 'Import captions (video time)…', detail: 'Times are seconds into the whole video', icon: <FileUp size={15} />, run: () => props.onImport('video') }] : [],
          ...(['srt', 'vtt', 'ass'] as const).map(format => ({ label: `Save as ${format.toUpperCase()}…`, icon: <FileDown size={15} />, run: () => props.onSave(format) })),
        ]}><Ellipsis size={16} /></Menu>} />}
        {tab === 'captions' && !written && !editor.editing && props.canUseFiles && <div className="caption-files" role="group" aria-label="Caption files">
          <button type="button" className="button outline small" disabled={props.busy} onClick={() => props.onImport(props.clipSelected ? 'clip' : 'video')}
            title={props.clipSelected ? 'Times in the file start at the beginning of this clip' : 'Times in the file are seconds into the video'}>Import captions…</button>
          {props.clipSelected && <button type="button" className="button outline small" disabled={props.busy} onClick={() => props.onImport('video')}
            title="Times in the file are seconds into the whole video">Import (video time)…</button>}
        </div>}
        {tab === 'style' && (style && track && track.cues.length > 0 && !editor.editing ? <>
          <div className="field-label">Look</div>
          <div className="looks" role="radiogroup" aria-label="Caption look">{CAPTION_LOOKS.map(look =>
            <button key={look.id} role="radio" aria-checked={currentLook?.id === look.id} className={`look look-${look.id}`}
              onClick={() => onStyle(applyLook(style, look))}>{look.label}</button>)}</div>
          <div className="field-label">Placement</div>
          <div className="field-row"><span>Position</span>
            <div className="seg" role="group" aria-label="Caption position">{(['top', 'middle', 'bottom'] as const).map(place =>
              <button key={place} aria-pressed={!style.points?.[props.format] && style.position === place}
                onClick={() => onStyle({ ...style, position: place, points: { ...style.points, [props.format]: undefined } })}>{place[0].toUpperCase() + place.slice(1)}</button>)}</div></div>
          <label className="field-row"><span>Text size</span>
            <PercentInput min={55} max={200} step={5} value={scale} label="Caption text size"
              onCommit={value => onStyle({ ...style, scale: value / 100 })} /></label>
          <div className="field-label">Text and outline</div>
          <CaptionStylePanel key={props.editorKey} embedded style={style}
            format={props.format} editing={editor.editing} canApplyStyle={props.canApplyStyle}
            onStyle={onStyle} onApplyStyle={props.onApplyStyle} onClose={() => onTab('captions')} />
          <div className="sheet-actions">
            <button className="button primary" disabled={props.busy} onClick={() => props.onApplyStyle(style)}
              title={`Give all ${props.clipCount > 1 ? `${props.clipCount} clips` : 'clips'} this look, position and size`}>
              <Copy size={14} /> Apply to all clips</button>
          </div>
        </> : <p className="sheet-note">{editor.editing ? 'Captions are being generated…' : <>Add captions to this clip first, then style them here. <button type="button" className="link-button" onClick={() => onTab('captions')}>Go to Captions</button></>}</p>)}
      </div>
    </> : <div className="empty-queue">
      <Subtitles size={21} />
      <p>{props.emptyReason}</p>
    </div>}
  </section>
}

import type { Path } from '../edit-path.ts'
import { MoreHorizontal, Pause, Play, RectangleHorizontal, Scan, SkipBack, SkipForward, StepBack, StepForward, Volume1, Volume2, VolumeX } from 'lucide-react'
import { useRef } from 'react'
import type { EditDocument, Item } from '../edit-doc.ts'
import type { Props } from '../edit-properties'
import { GUIDES, GUIDE_LABELS, type Guide } from '../edit-guides'
import { EditCanvas } from '../EditCanvas'
import { PreviewActions } from '../EditDirector'
import type { Director } from '../useDirector'
import { Choice, Menu, Range } from '../ui/controls'
import { preciseClock } from './edits-format.ts'

/** The player: what the preview shows, the picture with its guides, the scrub bar and the transport. */
export function EditViewer({ doc, screen, review, director, item, hidden, total, original, compare, guide, guides, onFormat, adjustCanvas, setNotice }: {
  doc: EditDocument
  screen: EditDocument | null
  /** True while a style proposal is being reviewed. */
  review: boolean
  director: Director
  item: Item | undefined
  hidden: boolean
  total: number
  original: boolean
  compare: (on: boolean) => void
  guide: Guide
  guides: (next: Guide) => void
  onFormat: (format: EditDocument['format']) => void
  adjustCanvas: (patch: { x?: number; y?: number; scale?: number; path?: Path }, done: boolean) => void
  setNotice: (text: string) => void
}) {
  const { run, playback } = director
  const { time, playing, seek, pause } = playback
  const loud = useRef(1)
  const mute = () => { if (playback.volume) { loud.current = playback.volume; playback.setVolume(0) } else playback.setVolume(loud.current) }
  const stage = screen?.format === 'landscape' ? 'landscape' : 'portrait'
  return <div className="edit-viewer">
    <div className="edit-panel-head preview-head">
      {run && <b className="preview-name">{run.before?'Original':'● Live preview'}</b>}
      <PreviewActions d={director}/>
      {review && <span className="preview-draft">AI draft</span>}
      <div className="titlebar-space" />
      {!run&&!review&&<Choice inline label="Frame shape" icon={<RectangleHorizontal size={16} aria-hidden="true" />} value={doc.format}
        options={[{ value: 'landscape', label: '16:9' }, { value: 'portrait', label: '9:16' }]}
        onChange={onFormat} />}
      <Choice inline label="Guides" title="Guides on the preview" value={original ? 'compare' : guide}
        options={[...GUIDES.map(value => ({ value: value as string, label: GUIDE_LABELS[value] })), { value: 'compare', label: 'Compare with the original' }]}
        onChange={v => { compare(v === 'compare'); if (v !== 'compare') guides(v as Guide) }} />
      <span className="edit-head-bar" aria-hidden="true" />
      <button type="button" className="icon-button" aria-label="Fullscreen" title="Fullscreen"
        onClick={e => void e.currentTarget.closest('.edit-viewer')?.querySelector('.edit-stage')?.requestFullscreen()}><Scan size={16} aria-hidden="true" /></button>
      <Menu label="More preview settings" className="ui-icon" items={[
        { label: guide === 'off' ? 'Show the safe area' : 'Hide the guides', run: () => guides(guide === 'off' ? 'safe' : 'off') },
        { label: original ? 'Stop comparing' : 'Compare with the original', run: () => compare(!original) },
      ]}><MoreHorizontal size={16} aria-hidden="true" /></Menu>
    </div>
    <div className="edit-frame">
      <div className={`edit-stage ${stage}`}>
        {!hidden && screen && <EditCanvas doc={screen} playback={playback} selected={review ? undefined : item} original={original} onError={setNotice}
          guide={guide} resize={(scale,done)=>adjustCanvas({scale},done)} onPath={(path,done)=>adjustCanvas({path},done)} onChange={(x,y,done)=>adjustCanvas({x,y},done)}/>}
        {run?.frame && !run.before && <span className="cut-overlay">{run.frame.label}</span>}
      </div>
    </div>
    <div className="cut-scrub">
      {run?.frame&&!run.before&&total>0&&<span style={{left:100*run.frame.at/total+'%',width:100*(run.frame.until-run.frame.at)/total+'%'}}/>}
      <input className="cut-seek" aria-label="Preview position" type="range" min={0} max={total} step={.01} value={Math.min(total,time)} style={{background:'linear-gradient(to right,var(--lime) '+(100*time/(total||1))+'%,#464744 0)'}} onChange={e=>seek(+e.target.value)}/></div>
    <div className="edit-transport">
      <span className="mono edit-clock"><span className="now">{preciseClock(time)}</span> <span className="total">/ {preciseClock(total)}</span></span>
      <div className="titlebar-space" />
      <div className="transport-keys">
        <button className="icon-button" aria-label="Go to start" title="Go to start (Home)" onClick={()=>{pause();seek(0)}}><SkipBack size={16} aria-hidden="true" /></button>
        <button className="icon-button" aria-label="Previous frame" title="Previous frame (comma)" onClick={()=>{pause();seek(time-1/30)}}><StepBack size={16} aria-hidden="true" /></button>
        <button type="button" className="icon-button play" aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" disabled={total <= 0} onClick={playback.toggle}>
          {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}</button>
        <button className="icon-button" aria-label="Next frame" title="Next frame (full stop)" onClick={()=>{pause();seek(time+1/30)}}><StepForward size={16} aria-hidden="true" /></button>
        <button className="icon-button" aria-label="Go to end" title="Go to end (End)" onClick={()=>{pause();seek(total)}}><SkipForward size={16} aria-hidden="true" /></button>
      </div>
      <div className="titlebar-space" />
      <Choice inline label="Preview speed" title="Playback speed" value={playback.speed}
        options={[.5, 1, 1.5, 2].map(sp => ({ value: sp, label: sp + '×' }))} onChange={playback.setSpeed} />
      <span className="edit-head-bar" aria-hidden="true" />
      <span className="transport-volume" title="How loud the preview is. The exported video is not changed">
        <button type="button" className="icon-button" aria-label={playback.volume ? 'Mute the preview' : 'Unmute the preview'} aria-pressed={!playback.volume} title={playback.volume ? 'Mute the preview' : 'Unmute the preview'} onClick={mute}>
          {!playback.volume ? <VolumeX size={16} aria-hidden="true" /> : playback.volume < .5 ? <Volume1 size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}</button>
        <Range label="Preview volume" min={0} max={1} step={.01} value={playback.volume} onChange={playback.setVolume} />
      </span>
    </div>
  </div>
}

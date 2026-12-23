/** The bar under the Clips preview, and what the preview shows before a video is open. */
import type { CSSProperties } from 'react'
import { ChevronLeft, ChevronRight, Clapperboard, FastForward, FolderOpen, LoaderCircle, Monitor, Pause, Play, Rewind, Smartphone, Square, Volume2, VolumeX, X } from 'lucide-react'
import type { Format } from '../preferences'
import { ClockDisplay } from './playback'
import { useOutputFormat } from './derived'

export const FORMATS = {
  landscape: { ratio: '16:9', aspect: 16 / 9, size: '1920 × 1080', label: 'Landscape', icon: Monitor },
  portrait: { ratio: '9:16', aspect: 9 / 16, size: '1080 × 1920', label: 'Portrait', icon: Smartphone },
}

/** The size and shape of the format the selected clip exports in. */
export const useActiveFormat = () => FORMATS[useOutputFormat()]

export type TransportProps = {
  format: Format
  onFormat: (format: Format) => void
  /** The selected clip is being exported, so its format cannot change. */
  formatLocked: boolean
  disabled: boolean
  onSeekBy: (seconds: number) => void
  /** A joined clip preview is being prepared; the play button cancels it. */
  preparing: boolean
  playing: boolean
  onTogglePlay: () => void
  playDisabled: boolean
  duration: number
  toView: (time: number) => number
  /** A joined clip preview is showing; it can be closed to go back to the source video. */
  onClosePreview: (() => void) | null
  hasSource: boolean
  muted: boolean
  volume: number
  onMuted: (muted: boolean) => void
  onVolume: (volume: number) => void
}

export function Transport(props: TransportProps) {
  const { disabled, muted, volume } = props
  return <div className="transport">
    <div className="seg format-options" role="group" aria-label="Output format">
      {(Object.keys(FORMATS) as Format[]).map(option => <button key={option} title={`${FORMATS[option].label} ${FORMATS[option].ratio}`}
        aria-pressed={option === props.format} disabled={props.formatLocked} onClick={() => props.onFormat(option)}>{FORMATS[option].ratio}</button>).reverse()}
    </div>
    <button className="icon-button compact" aria-label="Seek back 5 seconds" title="Back 5 seconds (Shift ←)" disabled={disabled} onClick={() => props.onSeekBy(-5)}><Rewind size={15} /></button>
    <button className="icon-button compact" aria-label="Seek back 1 second" data-step title="Back 1 second (←)" disabled={disabled} onClick={() => props.onSeekBy(-1)}><ChevronLeft size={16} /></button>
    <button className="icon-button play" aria-label={props.preparing ? 'Cancel clip preview' : props.playing ? 'Pause' : 'Play'} title="Play / pause (Space)"
      onClick={props.onTogglePlay} disabled={props.playDisabled}>
      {props.preparing ? <Square size={14} /> : props.playing ? <Pause size={18} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
    </button>
    <button className="icon-button compact" aria-label="Seek forward 1 second" data-step title="Forward 1 second (→)" disabled={disabled} onClick={() => props.onSeekBy(1)}><ChevronRight size={16} /></button>
    <button className="icon-button compact" aria-label="Seek forward 5 seconds" title="Forward 5 seconds (Shift →)" disabled={disabled} onClick={() => props.onSeekBy(5)}><FastForward size={15} /></button>
    <ClockDisplay duration={props.duration} toView={props.toView} />
    {props.onClosePreview && <button className="icon-button compact" title="Return to source preview" aria-label="Return to source preview" onClick={props.onClosePreview}><X size={16} /></button>}
    <div className="transport-audio" role="group" aria-label="Preview audio">
      <button className="icon-button compact mute" aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} disabled={!props.hasSource} onClick={() => props.onMuted(!muted)}>
        {muted || !volume ? <VolumeX size={17} /> : <Volume2 size={17} />}
      </button>
      <input className="slim-range" style={{ '--fill': (muted ? 0 : volume) / 100 } as CSSProperties}
        aria-label="Preview volume" title="Preview volume" type="range" min={0} max={100}
        value={muted ? 0 : volume} disabled={!props.hasSource}
        onChange={event => props.onVolume(event.target.valueAsNumber)} />
    </div>
  </div>
}

/** Shown in the preview before a video is open, or while a linked video is still arriving. */
export function ImportPrompt({ preparingLink, loading, onBrowse }: { preparingLink: boolean; loading: boolean; onBrowse: () => void }) {
  return <div className="import">
    <div className="import-graphic" aria-hidden="true"><div /><div /><span><Clapperboard size={31} strokeWidth={1.5} /></span></div>
    <h1>{preparingLink ? 'Preparing video…' : 'Drop a long video here'}</h1>
    <p>{preparingLink ? 'Editing opens as soon as footage is ready.' : 'Then describe the clips you want, or mark them by hand.'}</p>
    <button className="button outline browse" onClick={onBrowse} disabled={loading || preparingLink}>
      {loading ? <LoaderCircle size={17} className="spin" /> : <FolderOpen size={17} />} {loading ? 'Opening video…' : 'Browse files'}
    </button>
    <span className="file-types">MP4, MOV, MKV, WebM and more</span>
  </div>
}

import { clipDuration, type Clip } from './clip'
import { CLIP_SPEEDS, clipRate, outputSeconds, rateLabel } from './clip-speed'
import { Choice } from './ui/controls'

/** How fast the selected clip plays and exports, in the Frame panel. */
export function ClipSpeedField({ clip, disabled, joinedPreview, onChange }: {
  clip: Clip; disabled: boolean; /** The preview with an intro, outro or cuts is on screen. */ joinedPreview: boolean; onChange: (rate: number) => void
}) {
  const rate = clipRate(clip)
  return <>
    <div className="field-label">Speed of this clip</div>
    <Choice label="Clip speed" value={rate} disabled={disabled}
      options={CLIP_SPEEDS.map(value => ({ value, label: value === 1 ? 'Normal' : rateLabel(value) }))} onChange={onChange} />
    <p className="sheet-note">{rate === 1
      ? 'Speeds up or slows down the picture and its sound together. Music stays at its own speed.'
      : `Exports ${clipDuration(outputSeconds(clip, clip))} long, from ${clipDuration(clip.end - clip.start)} of footage. Captions follow.`}
      {rate !== 1 && joinedPreview ? ' The preview with an intro, outro or cuts plays at normal speed; the exported file is at this speed.' : ''}</p>
  </>
}

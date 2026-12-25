import { clipDuration, type Clip } from './clip'
import { CLIP_SPEEDS, clipRate, outputSeconds, rateLabel } from './clip-speed'
import { Choice } from './ui/controls'

/** How fast the selected clip plays and exports, in the Frame panel. */
export function ClipSpeedField({ clip, disabled, onChange }: {
  clip: Clip; disabled: boolean; onChange: (rate: number) => void
}) {
  const rate = clipRate(clip)
  return <>
    <div className="field-label">Clip speed</div>
    <Choice bare label="Clip speed" value={rate} disabled={disabled}
      options={CLIP_SPEEDS.map(value => ({ value, label: value === 1 ? 'Normal' : rateLabel(value) }))} onChange={onChange} />
    <p className="sheet-note">{rate === 1
      ? 'Speeds up or slows down the picture and its sound together. Music stays at its own speed.'
      : `Exports ${clipDuration(outputSeconds(clip, clip))} long, from ${clipDuration(clip.end - clip.start)} of footage. Captions follow.`}</p>
  </>
}

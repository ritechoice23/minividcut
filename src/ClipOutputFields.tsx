import type { ReactNode } from 'react'
import { CLIP_FPS_OPTIONS, CLIP_PRESET_OPTIONS, clipPresetId, clipPresetOutput, type ClipOutput } from './clip-output'
import { LOUDNESS_OPTIONS, SIZE_OPTIONS } from './edit-presets'
import { Choice } from './ui/controls'

const LOUDNESS = [{ value: 0, label: 'Leave as it is' }, ...LOUDNESS_OPTIONS]

/** The preset, size, frame rate and loudness of exported clips. `row` draws each one the way its screen lays out settings. */
export function ClipOutputFields({ output, disabled, onChange, row }: {
  output: ClipOutput; disabled?: boolean; onChange: (output: ClipOutput) => void
  row: (title: string, detail: string, control: ReactNode) => ReactNode
}) {
  const { clipResolution, clipFps, clipLoudness } = output
  return <>
    {row('Preset', 'Sets the size, frame rate and loudness together.',
      <Choice bare label="Clip export preset" value={clipPresetId(output)} options={CLIP_PRESET_OPTIONS} disabled={disabled}
        onChange={id => { const preset = clipPresetOutput(id); if (preset) onChange(preset) }} />)}
    {row('Size', 'Larger takes longer. It cannot add detail the video does not have.',
      <Choice bare label="Clip size" value={clipResolution} options={SIZE_OPTIONS} disabled={disabled}
        onChange={value => onChange({ ...output, clipResolution: value })} />)}
    {row('Frame rate', 'Clips with an intro or outro are put together at 30 fps first.',
      <Choice bare label="Clip frame rate" value={clipFps} options={CLIP_FPS_OPTIONS} disabled={disabled}
        onChange={value => onChange({ ...output, clipFps: value })} />)}
    {row('Loudness', 'Brings every clip to one level, so none is much quieter than the rest.',
      <Choice bare label="Clip loudness" value={clipLoudness} options={LOUDNESS} disabled={disabled}
        onChange={value => onChange({ ...output, clipLoudness: value })} />)}
  </>
}

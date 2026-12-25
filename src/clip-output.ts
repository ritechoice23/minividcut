// The size, frame rate and loudness of exported clips. Edits keeps its own copy of these choices, from the same presets.
import { EXPORT_PRESETS } from './edit-presets.ts'
import type { Format } from './preferences.ts'

export type ClipOutput = {
  /** The shorter side of the picture in pixels. */
  clipResolution: number
  /** Frames per second; 0 keeps the video's own. */
  clipFps: number
  /** Loudness in LUFS; 0 leaves the sound as it is. */
  clipLoudness: number
}

export const STANDARD_OUTPUT: ClipOutput = { clipResolution: 1080, clipFps: 0, clipLoudness: -14 }

const PRESETS: { id: string; label: string; output: ClipOutput }[] = [
  { id: 'standard', label: 'Standard', output: STANDARD_OUTPUT },
  ...EXPORT_PRESETS.map(({ id, label, height, fps, loudness }) => ({ id, label, output: { clipResolution: height, clipFps: fps, clipLoudness: loudness } })),
]

export const CLIP_PRESET_OPTIONS = [...PRESETS.map(({ id, label }) => ({ value: id, label })), { value: 'custom', label: 'Custom' }]
export const CLIP_FPS_OPTIONS = [{ value: 0, label: 'Same as the video' }, ...[24, 30, 60].map(value => ({ value, label: `${value} fps` }))]

/** The preset with exactly these settings, or `custom` when they were set one by one. */
export const clipPresetId = (output: ClipOutput) => PRESETS.find(({ output: preset }) => preset.clipResolution === output.clipResolution
  && preset.clipFps === output.clipFps && preset.clipLoudness === output.clipLoudness)?.id ?? 'custom'

export const clipPresetOutput = (id: string) => PRESETS.find(preset => preset.id === id)?.output

/** The three settings as the export command takes them; one that is left out changes nothing. */
export const outputOptions = ({ clipResolution, clipFps, clipLoudness }: ClipOutput) => ({
  height: clipResolution, ...(clipFps ? { fps: clipFps } : {}), ...(clipLoudness ? { loudness: clipLoudness } : {}),
})

/** For example "1080 × 1920". */
export function frameSize(format: Format, height: number) {
  const long = height * 16 / 9
  return format === 'portrait' ? `${height} × ${long}` : `${long} × ${height}`
}

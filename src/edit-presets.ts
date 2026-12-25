/** One choice that sets the export size, frame rate and loudness for a place the video is going. */
export type ExportPreset = { id: string; label: string; height: number; fps: number; loudness: number }

export const EXPORT_PRESETS: readonly ExportPreset[] = [
  { id: 'short', label: 'TikTok, Reels and Shorts', height: 1080, fps: 30, loudness: -14 },
  { id: 'youtube', label: 'YouTube', height: 1440, fps: 30, loudness: -14 },
  { id: 'podcast', label: 'Podcast video', height: 1080, fps: 30, loudness: -16 },
  { id: 'film', label: 'Film look', height: 1080, fps: 24, loudness: -23 },
  { id: 'draft', label: 'Quick draft', height: 720, fps: 30, loudness: 0 },
]

/** The preset that matches these settings exactly, or undefined when they were set by hand. */
export const presetFor = (settings: { editResolution: number; editFps: number; editLoudness: number }) =>
  EXPORT_PRESETS.find(preset => preset.height === settings.editResolution && preset.fps === settings.editFps && preset.loudness === settings.editLoudness)

export const SIZE_OPTIONS = [720, 1080, 1440, 2160].map(value => ({ value, label: value === 2160 ? '4K (2160p)' : `${value}p` }))
export const LOUDNESS_OPTIONS = [
  { value: -14, label: '-14 LUFS (online video)' }, { value: -16, label: '-16 LUFS (podcast)' }, { value: -23, label: '-23 LUFS (broadcast)' },
]

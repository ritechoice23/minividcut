// The one-sentence answer to "what will happen when I press Export?", shown
// next to the button so nobody has to piece it together from the options.

import type { Format, Privacy, Quality } from './preferences'

const FORMAT_LABEL: Record<Format, string> = { portrait: '9:16 vertical', landscape: '16:9' }
const QUALITY_LABEL: Record<Quality, string> = { compact: 'Compact', compatible: 'Compatible', lossless: 'Lossless' }
const PRIVACY_LABEL: Record<Privacy, string> = { private: 'private', unlisted: 'unlisted', public: 'public' }

/** The last folder in a path, e.g. "Moon" for "C:\Clips\Moon". */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

export type ExportPlanInput = {
  clips: number
  /** Total length, already written out, e.g. "3m 07s". */
  duration: string
  format: Format
  quality: Quality
  /** Empty when the person is asked where to save each time. */
  folder: string
  upload: { channel: string; privacy: Privacy } | null
}

export function exportPlan(input: ExportPlanInput) {
  const { clips, upload } = input
  const noun = clips === 1 ? 'clip' : 'clips'
  const where = input.folder ? `saved to ${folderName(input.folder)}` : 'you choose where to save'
  const steps = [FORMAT_LABEL[input.format], QUALITY_LABEL[input.quality], where]
  if (upload) steps.push(`then uploaded to ${upload.channel || 'YouTube'} as ${PRIVACY_LABEL[upload.privacy]}`)
  return {
    headline: clips ? `${clips} ${noun} · ${input.duration}` : 'No clips chosen',
    detail: steps.join(' · '),
    action: clips ? `${upload ? 'Export & upload' : 'Export'} ${clips} ${noun}` : 'Choose clips to export',
  }
}

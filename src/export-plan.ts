// The one-sentence answer to "what will happen when I press the button?", shown
// next to it so nobody has to piece it together from the options. It also names
// the button: Export, Export & upload, Publish, or Schedule.

import type { Destination, Format, Privacy, Quality } from './preferences'

const FORMAT_LABEL: Record<Format, string> = { portrait: '9:16 vertical', landscape: '16:9' }
const QUALITY_LABEL: Record<Quality, string> = { compact: 'Compact', compatible: 'Compatible', lossless: 'Lossless' }
const SERVICE_LABEL: Record<Destination, string> = { youtube: 'YouTube', tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram' }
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
  /** Where files are saved: '' when the person is asked each time, null when no copy is kept. */
  folder: string | null
  upload: {
    channel: string
    /** TikTok clips arrive as drafts and Facebook and Instagram ones are published as Reels, so there is no privacy to choose. */
    destination?: Destination
    privacy: Privacy
    /** A short description of when videos go public, e.g. "1 per day from Tue 1 Dec …". Empty when not scheduled. */
    schedule: string
  } | null
}

export function exportPlan(input: ExportPlanInput) {
  const { clips, upload } = input
  const noun = clips === 1 ? 'clip' : 'clips'
  const steps = [FORMAT_LABEL[input.format], QUALITY_LABEL[input.quality]]
  if (input.folder !== null) steps.push(input.folder ? `saved to ${folderName(input.folder)}` : 'you choose where to save')
  if (upload) {
    const channel = upload.channel || SERVICE_LABEL[upload.destination ?? 'youtube']
    const lead = input.folder === null ? 'uploaded' : 'then uploaded'
    steps.push(upload.destination === 'tiktok' ? `${lead} to ${channel} as a draft`
      : upload.destination === 'facebook' || upload.destination === 'instagram' ? `${lead} to ${channel} as a Reel${upload.schedule ? `, ${upload.schedule}` : ''}`
      : upload.schedule ? `${lead} to ${channel}, ${upload.schedule}` : `${lead} to ${channel} as ${PRIVACY_LABEL[upload.privacy]}`)
    if (input.folder === null) steps.push('no copy kept on this PC')
  }
  const verb = !upload ? 'Export' : input.folder === null ? (upload.schedule ? 'Schedule' : 'Publish') : upload.schedule ? 'Export & schedule' : 'Export & upload'
  return {
    headline: clips ? `${clips} ${noun} · ${input.duration}` : 'No clips chosen',
    detail: steps.join(' · '),
    action: clips ? `${verb} ${clips} ${noun}` : 'Choose clips to export',
  }
}

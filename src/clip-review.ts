import type { Clip } from './clip'

export const REVIEW_OPTIONS = [
  { value: 'keep', label: 'Keep', key: '1' },
  { value: 'skip', label: 'Skip', key: '2' },
  { value: 'needs-edit', label: 'Needs edit', key: '3' },
] as const

export type ClipReviewStatus = typeof REVIEW_OPTIONS[number]['value']

export function clipReviewStatus(value: unknown) {
  return REVIEW_OPTIONS.find(option => option.value === value)?.value
}

export function reviewPosition(clips: readonly Clip[], cursor: number | null | undefined) {
  const saved = clips.findIndex(clip => clip.id === cursor)
  if (saved >= 0 || clips.length === 0) return saved
  return Math.max(0, clips.findIndex(clip => !clipReviewStatus(clip.reviewStatus)))
}

export function keptClipIds(clips: readonly Clip[]) {
  return new Set(clips.filter(clip => clip.reviewStatus === 'keep').map(clip => clip.id))
}

import type { EditFormat } from './edit-doc.ts'

/** What the person has in mind before the editor opens. Every part is optional; the editor works without it. */
export type Brief = {
  format: EditFormat
  pacing: 'relaxed' | 'balanced' | 'fast'
  captions: boolean
  tighten: boolean
  notes: string
}

export const PACING_LABELS: Record<Brief['pacing'], string> = { relaxed: 'Relaxed', balanced: 'Balanced', fast: 'Fast and punchy' }
export const MAX_NOTES = 400

export const defaultBrief = (): Brief => ({ format: 'portrait', pacing: 'balanced', captions: true, tighten: true, notes: '' })

/** A brief read back from storage or a form: anything unexpected falls back to the default. */
export function cleanBrief(value: unknown): Brief {
  const base = defaultBrief()
  if (!value || typeof value !== 'object') return base
  const v = value as Record<string, unknown>
  return {
    format: v.format === 'landscape' ? 'landscape' : 'portrait',
    pacing: v.pacing === 'relaxed' || v.pacing === 'fast' ? v.pacing : 'balanced',
    captions: typeof v.captions === 'boolean' ? v.captions : base.captions,
    tighten: typeof v.tighten === 'boolean' ? v.tighten : base.tighten,
    notes: typeof v.notes === 'string' ? v.notes.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_NOTES) : '',
  }
}

/**
 * The request the assistant gets for a first pass. It is an ordinary request, so what comes back is a
 * preview the person can change by hand or discard before keeping it.
 */
export function briefPrompt(brief: Brief): string {
  const parts = [
    `Make a first pass of this ${brief.format === 'portrait' ? 'vertical (9:16)' : 'wide (16:9)'} video.`,
    brief.tighten ? 'Cut dead air, false starts and repeated takes.' : 'Keep every take; do not cut anything out.',
    brief.pacing === 'fast' ? 'Pace it fast and punchy, with short scenes.' : brief.pacing === 'relaxed' ? 'Pace it relaxed, and let moments breathe.' : 'Keep a balanced pace.',
    brief.captions ? 'Add captions.' : 'Do not add captions.',
  ]
  if (brief.notes) parts.push(`What the person has in mind: ${brief.notes}`)
  return parts.join(' ')
}

/** Words the person is asked to record, and where they go. */
export type Line = {
  id: string
  text: string
  at: number
  /** Up to here, what was said before is silenced and the new words take its place. */
  until?: number
}
export const MAX_LINES = 20
export const MAX_LINE_TEXT = 600
export const MAX_LINE_SECONDS = 120

export function parseLines(value: unknown): Line[] | undefined {
  if (!Array.isArray(value)) return undefined
  const lines: Line[] = []
  for (const entry of value.slice(0, MAX_LINES)) {
    const line = entry as Record<string, unknown> | null
    if (!line || typeof line.id !== 'string' || !/^v\d{1,4}$/.test(line.id) || lines.some(other => other.id === line.id)) continue
    if (typeof line.text !== 'string' || !line.text.trim() || typeof line.at !== 'number' || !Number.isFinite(line.at) || line.at < 0) continue
    const until = typeof line.until === 'number' && line.until > line.at && line.until - line.at <= MAX_LINE_SECONDS ? line.until : undefined
    lines.push({ id: line.id, text: line.text.slice(0, MAX_LINE_TEXT), at: line.at, ...(until !== undefined && { until }) })
  }
  return lines.length ? lines : undefined
}

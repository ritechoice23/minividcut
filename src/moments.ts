import type { CaptionCue } from './captions'
import type { Range } from './clip'

export const MOMENT_BATCH_SECONDS = 90
export const DEFAULT_MOMENT_QUERY = 'The most important takeaway or memorable moment'
/** `reason` and `score` are only set when an installed assistant picked the clip. */
export type Moment = Range & { text: string; cues: CaptionCue[]; reason?: string; score?: number }

export type MomentSearchStatus = string | { phase: string; target: number; detail?: string }

export function momentStatusText(status: MomentSearchStatus, resultCount: number) {
  if (typeof status === 'string') return status
  return `${status.phase} · ${resultCount} of ${status.target} found${status.detail ? ` · ${status.detail}` : ''}`
}

/**
 * One-click searches. Each request is short and concrete because the
 * on-device model matches plain descriptions far better than long prompts.
 */
export const MOMENT_PRESETS: readonly { id: string; label: string; request: string }[] = [
  { id: 'takeaways', label: 'Key takeaways', request: DEFAULT_MOMENT_QUERY },
  { id: 'trending', label: 'Trending hooks', request: 'a bold, surprising statement that grabs attention fast' },
  { id: 'motivational', label: 'Motivational', request: 'motivational moments that push the listener to take action' },
  { id: 'inspiring', label: 'Inspiring', request: 'inspiring words about hope, purpose or never giving up' },
  { id: 'funny', label: 'Funny', request: 'the funniest moment, a joke or a witty line' },
  { id: 'story', label: 'Stories', request: 'a personal story with a clear lesson or turning point' },
  { id: 'tips', label: 'Tips & how-to', request: 'practical tips or step by step advice' },
  { id: 'facts', label: 'Surprising facts', request: 'surprising facts or numbers people would share' },
  { id: 'emotional', label: 'Emotional', request: 'an emotional, heartfelt moment' },
  { id: 'quotes', label: 'Quotable lines', request: 'a short quotable line that works on its own' },
]

export function momentLimit(prompt: string, fallback: number) {
  const durations = [...prompt.matchAll(/(?:no more than|not more than|at most|up to|under|less than|max(?:imum)?(?: of)?)\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m)\b/gi)]
  return Math.min(fallback, ...durations.map(([, amount, unit]) => Number(amount) * (/^m/i.test(unit) ? 60 : 1)))
}

const CLOCK = String.raw`\d+:\d{2}(?::\d{2})?`
const UNIT = String.raw`(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])`
const AMOUNT = String.raw`\d+(?:\.\d+)?\s*${UNIT}(?:\s*(?:and\s+)?\d+(?:\.\d+)?\s*${UNIT})*`
const POINT = String.raw`(?:${CLOCK}|${AMOUNT})`
const HEAD = String.raw`(?:,?\s*(?:and\s+)?(?:only\s+)?(?:start(?:ing)?|begin(?:ning)?|search(?:ing)?|look(?:ing)?)?\s*)`

const unitSeconds = (unit: string) => /^h/i.test(unit) ? 3600 : /^m/i.test(unit) ? 60 : 1

/** "1:30:00", "5 hours", "1h30m" or "1 hour 30 minutes" as seconds. `fallback` is the unit for a bare number. */
function pointSeconds(text: string, fallback?: string) {
  const clock = text.trim().match(new RegExp(`^${CLOCK}$`))
  if (clock) return text.trim().split(':').reduce((total, part) => total * 60 + Number(part), 0)
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)?/gi)]
  if (!parts.length) return NaN
  return parts.reduce((total, [, amount, unit]) => total + Number(amount) * unitSeconds(unit ?? fallback ?? 's'), 0)
}

export type MomentWindow = { range: Range; rest: string } | { error: string; rest: string } | null

/**
 * Reads where in the video the user wants to search ("from 5 hours", "after
 * 1:30:00", "between 20 and 40 minutes", "until 2h", "in the first 10 minutes",
 * "in the last hour"). `rest` is the prompt with that wording removed. Returns
 * null when the prompt names no part of the video, and an error when the part
 * it names does not fit inside the video.
 */
export function momentWindow(prompt: string, duration: number): MomentWindow {
  let rest = prompt
  let start: number | undefined
  let end: number | undefined
  const take = (pattern: RegExp, use: (match: RegExpMatchArray) => void) => {
    const match = rest.match(pattern)
    if (!match) return
    use(match)
    rest = rest.replace(match[0], ' ')
  }
  // "between 5 and 10 hours", "from 1:00:00 to 2:00:00", "5h to 10h": the first
  // point borrows the second one's unit when it has none.
  const span = (first: string, second: string) => {
    const unit = second.match(/[a-z]+\s*$/i)?.[0].trim()
    const from = new RegExp(`^${CLOCK}$`).test(first.trim()) || /[a-z]/i.test(first) ? pointSeconds(first) : pointSeconds(first, unit)
    start = from
    end = pointSeconds(second)
  }
  take(new RegExp(`${HEAD}\\b(?:between|from)\\s+(${POINT}|\\d+(?:\\.\\d+)?)\\s*(?:to|until|till|and|-|–)\\s*(${POINT})`, 'i'), match => span(match[1], match[2]))
  take(new RegExp(`${HEAD}\\b(?:in|within|during)\\s+the\\s+first\\s+(${AMOUNT})`, 'i'), match => { start = 0; end = pointSeconds(match[1]) })
  take(new RegExp(`${HEAD}\\b(?:in|within|during|from)\\s+the\\s+last\\s+(${AMOUNT}|hour|minute)(?:\\s+of\\s+the\\s+(?:video|recording|stream))?`, 'i'), match => {
    start = duration - (/^\d/.test(match[1]) ? pointSeconds(match[1]) : unitSeconds(match[1]))
    end = duration
  })
  if (start === undefined) {
    take(new RegExp(`${HEAD}\\b(?:from|after|beyond|past|starting at|starting from|starting after|begin(?:ning)? at|begin(?:ning)? from)\\s+(?:the\\s+)?(${POINT})(?:\\s+(?:mark|onward|onwards))?`, 'i'), match => { start = pointSeconds(match[1]) })
  }
  if (end === undefined) {
    take(new RegExp(`${HEAD}\\b(?:until|till|before|ending (?:at|by)|stop(?:ping)? at|up to the)\\s+(?:the\\s+)?(${POINT})(?:\\s+mark)?`, 'i'), match => { end = pointSeconds(match[1]) })
  }
  if (start === undefined && end === undefined) return null
  rest = rest.replace(/\s+/g, ' ').replace(/^[\s,;]+|[\s,;]+$/g, '')
  const from = start ?? 0
  const to = Math.min(end ?? duration, duration)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0) return { error: 'Enter a start and end time that make sense.', rest }
  if (from >= duration) return { error: `That starts after the video ends (${Math.round(duration)} seconds long).`, rest }
  if (to - from < 5) return { error: 'The part of the video to search must be at least a few seconds long.', rest }
  return { range: { start: from, end: to }, rest }
}

/**
 * Turns what the user typed into the plain description the model handles
 * best: length limits (already applied by momentLimit) and request filler
 * like "find me 5 clips of" are removed, leaving just the topic.
 */
export function momentRequest(prompt: string) {
  const topic = prompt
    .replace(/,?\s*(?:no more than|not more than|at most|up to|under|less than|max(?:imum)?(?: of)?)\s+\d+(?:\.\d+)?\s*(?:seconds?|secs?|s|minutes?|mins?|m)\b/gi, '')
    .replace(/^\s*(?:please\s+)?(?:find|show|give|get|pull|extract|cut|make)(?:\s+me)?\s+/i, '')
    .replace(/^(?:the\s+)?(?:\d+|a few|some|all(?: the)?)\s+/i, '')
    .replace(/^(?:short\s+)?(?:clips?|moments?|parts?|bits?|sections?|highlights?)\s+(?:of|about|with|where|that|on)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return topic || DEFAULT_MOMENT_QUERY
}

// Lines that make a poor short no matter what the user asked for.
const BOILERPLATE = /\b(?:subscribe|hit the bell|notification bell|link in the (?:description|bio)|welcome back|thanks for watching|see you (?:next time|in the next)|this video is sponsored|our sponsor|let me know in the comments|smash (?:that|the) like)\b/i
const SENTENCE_END = /[.!?…]["'”’)]?$/

/** Whether a candidate carries enough substance to be worth asking the model about. */
export function momentWorthy(text: string) {
  return text.split(/\s+/).filter(Boolean).length >= 6 && !BOILERPLATE.test(text)
}

export function momentCandidates(cues: CaptionCue[], range: Range, limit: number): Moment[] {
  const speech = cues.filter(cue => cue.text.trim() && cue.start >= range.start && cue.end <= range.end && cue.end > cue.start)
  // Longer clips tolerate longer pauses so a group can still reach the length
  // the user asked for, while short clips keep breaking at natural pauses.
  const pause = Math.min(Math.max(2.5, limit * 0.25), 10)
  const moments: Moment[] = []
  let index = 0
  while (index < speech.length) {
    const first = speech[index++]
    if (first.end - first.start > limit) continue
    const group = [first]
    let end = first.end
    while (index < speech.length && speech[index].end - first.start <= limit &&
      speech[index].start - end <= pause) {
      const cue = speech[index++]
      group.push(cue)
      end = cue.end
    }
    // When the length limit cuts a thought off mid-sentence, end on the last
    // complete sentence instead (if that keeps at least half the length) and
    // let the next candidate start cleanly at the following sentence.
    const cutShort = index < speech.length && speech[index].start - end <= pause
    if (cutShort && !SENTENCE_END.test(group[group.length - 1].text.trim())) {
      let last = group.length - 2
      while (last >= 0 && !SENTENCE_END.test(group[last].text.trim())) last--
      if (last >= 0 && group[last].end - first.start >= limit * 0.5) {
        index -= group.length - 1 - last
        group.length = last + 1
        end = group[last].end
      }
    }
    // A suggestion should use the seconds the user specified, not just the span
    // of its captions. Extend into trailing silence up to the limit, but never
    // cross into the next candidate or past the searchable range.
    const nextStart = index < speech.length ? speech[index].start : range.end
    const fullLength = Math.min(first.start + limit, range.end)
    end = Math.max(end, Math.min(fullLength, nextStart))
    moments.push({ start: first.start, end, text: group.map(cue => cue.text.trim()).join(' '), cues: group })
  }
  return moments
}

export function missingTranscriptRanges(range: Range, coverage: Range[]) {
  const missing: Range[] = []
  let position = range.start
  for (const covered of [...coverage].sort((a, b) => a.start - b.start)) {
    if (covered.end <= position || covered.start >= range.end) continue
    if (covered.start - position >= 1) missing.push({ start: position, end: covered.start })
    position = Math.min(range.end, covered.end)
  }
  if (range.end - position >= 0.05) missing.push({ start: position, end: range.end })
  return missing
}

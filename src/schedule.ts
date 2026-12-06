// When each clip should go public on YouTube. YouTube keeps a scheduled video
// private until its time, so a person can upload everything now and let the
// publishing spread itself over days. Everything here is in the person's own
// time zone (what they see on their clock) and only becomes UTC when sent.

export type ScheduleSettings = {
  /** The first day, as YYYY-MM-DD. */
  firstDate: string
  /** One time of day (HH:MM) for each video published on a day. */
  times: string[]
  /** How many go public each day, or 'all' to publish everything at the first time. */
  perDay: number | 'all'
  /** Mix up which clip goes on which day instead of following the list. */
  shuffle: boolean
  /** Changes the shuffle. The same seed always gives the same order. */
  seed: number
}

export const MAX_PER_DAY = 10
/** Times offered for the second, third… video of a day, in the order they are suggested. */
const SUGGESTED_TIMES = ['18:00', '09:00', '13:00', '21:00', '07:00', '15:00', '11:00', '20:00', '16:00', '22:00']
/** YouTube needs the time to be ahead; a few minutes of slack avoids a race with the upload. */
export const MIN_LEAD_MINUTES = 10

const pad = (value: number) => String(value).padStart(2, '0')

export function parseTime(text: string): { hours: number; minutes: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(text)
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  return hours < 24 && minutes < 60 ? { hours, minutes } : null
}

export function parseDate(text: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const real = new Date(year, month - 1, day)
  return real.getFullYear() === year && real.getMonth() === month - 1 && real.getDate() === day ? { year, month, day } : null
}

export function dateString(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Tomorrow, the natural place to start a schedule. */
export function tomorrow(now: Date): string {
  return dateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
}

/** Gives `times` exactly `count` entries, suggesting sensible new ones when it has to grow. */
export function resizeTimes(times: readonly string[], count: number): string[] {
  const wanted = Math.max(1, Math.min(MAX_PER_DAY, Math.floor(count) || 1))
  const next = times.filter(time => parseTime(time)).slice(0, wanted)
  if (next.length >= wanted) return next
  for (const suggestion of SUGGESTED_TIMES) {
    if (next.length >= wanted) break
    if (!next.includes(suggestion)) next.push(suggestion)
  }
  // Only when new times were added: tidy them into order once. Edited times stay where they are, so typing never makes the fields jump.
  return next.sort()
}

function sortedTimes(times: readonly string[]): { hours: number; minutes: number }[] {
  return times.map(parseTime).filter((time): time is { hours: number; minutes: number } => time !== null)
    .sort((a, b) => a.hours * 60 + a.minutes - (b.hours * 60 + b.minutes))
}

/** Tiny seeded random numbers, so a shuffle can be shown, kept, and repeated. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `result[i]` is the position clip `i` is published in. */
export function publishOrder(count: number, shuffle: boolean, seed: number): number[] {
  const order = Array.from({ length: count }, (_, index) => index)
  if (!shuffle) return order
  const random = seededRandom(seed * 2654435761)
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

/**
 * The go-public time of each clip, in list order. Clips are published in list
 * order (or shuffled), `perDay` of them each day at the chosen times. Empty
 * when the date or times are not usable yet.
 */
export function buildSchedule(count: number, settings: ScheduleSettings): Date[] {
  const date = parseDate(settings.firstDate)
  const times = sortedTimes(settings.times)
  if (!date || !times.length || count < 1) return []
  const perDay = settings.perDay === 'all' ? count : Math.max(1, Math.min(MAX_PER_DAY, Math.floor(settings.perDay)))
  const slots = settings.perDay === 'all' ? [times[0]] : times.slice(0, perDay)
  const order = publishOrder(count, settings.shuffle, settings.seed)
  return order.map(position => {
    const day = settings.perDay === 'all' ? 0 : Math.floor(position / slots.length)
    const time = slots[settings.perDay === 'all' ? 0 : position % slots.length]
    // The local clock decides: a 18:00 slot stays 18:00 across a daylight-saving change.
    return new Date(date.year, date.month - 1, date.day + day, time.hours, time.minutes, 0, 0)
  })
}

/** Why the schedule cannot be used, or null when it is fine. */
/** Facebook refuses to hold a Reel for longer than this, so a schedule has to stay inside it. */
export const FACEBOOK_MAX_DAYS = 29

export function scheduleProblem(dates: readonly Date[], settings: ScheduleSettings, now: Date, facebook = false): string | null {
  if (!parseDate(settings.firstDate)) return 'Pick the first day.'
  if (!sortedTimes(settings.times).length) return 'Pick a time of day.'
  if (settings.perDay !== 'all' && sortedTimes(settings.times).length < Math.min(MAX_PER_DAY, Math.floor(settings.perDay))) return 'Pick a time for each video of the day.'
  const daily = settings.perDay === 'all' ? [] : settings.times.slice(0, Math.min(MAX_PER_DAY, Math.floor(settings.perDay)))
  if (new Set(daily).size < daily.length) return 'Each time of the day has to be different.'
  if (!dates.length) return null
  const earliest = Math.min(...dates.map(date => date.getTime()))
  if (earliest < now.getTime() + MIN_LEAD_MINUTES * 60_000) return `The first video has to go public at least ${MIN_LEAD_MINUTES} minutes from now. Pick a later day or time.`
  if (facebook && Math.max(...dates.map(date => date.getTime())) > now.getTime() + FACEBOOK_MAX_DAYS * 86_400_000) {
    return `Facebook can only hold a Reel for up to ${FACEBOOK_MAX_DAYS} days. Pick fewer clips a day or an earlier last day.`
  }
  return null
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Mon 1 Dec" */
export function formatDay(date: Date): string {
  return `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
}

/** "Mon 1 Dec, 18:00" */
export function formatWhen(date: Date): string {
  return `${formatDay(date)}, ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** What YouTube is sent: the exact moment, in UTC. */
export function publishAtIso(date: Date): string {
  return date.toISOString()
}

/** One line for the footer, e.g. "2 per day from Mon 1 Dec to Wed 10 Dec, at 09:00 and 18:00". */
export function describeSchedule(dates: readonly Date[], settings: ScheduleSettings): string {
  if (!dates.length) return ''
  const sorted = [...dates].sort((a, b) => a.getTime() - b.getTime())
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  if (settings.perDay === 'all' || dateString(first) === dateString(last)) {
    return sorted.length === 1 ? `goes public ${formatWhen(first)}` : `all go public ${formatWhen(first)}`
  }
  const slots = sortedTimes(settings.times).slice(0, Math.min(MAX_PER_DAY, Math.floor(settings.perDay)))
    .map(time => `${pad(time.hours)}:${pad(time.minutes)}`)
  const at = slots.length > 1 ? `${slots.slice(0, -1).join(', ')} and ${slots[slots.length - 1]}` : slots[0]
  return `${settings.perDay} per day from ${formatDay(first)} to ${formatDay(last)}, at ${at}`
}

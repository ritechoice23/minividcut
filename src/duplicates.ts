// Spots a clip that was uploaded before, so it is not uploaded twice. Two things are
// compared: the uploads this PC remembers (which part of which video went where) and
// the videos already on a YouTube channel (their titles and lengths), which also
// covers uploads made elsewhere. This file is the pure part; usePublisher.ts keeps
// the history and asks YouTube.

import type { Destination } from './preferences'

/** Which part of which video a clip was cut from. */
export type Footage = { name: string; bytes: number; duration: number; ranges: [number, number][] }

/** One upload this PC remembers making. */
export type UploadRecord = {
  destination: Destination; channelId: string; videoId: string; url: string; title: string
  /** When it was uploaded, as UTC. */
  at: string
  footage?: Footage
}

/** The videos on a channel. `complete` is false when there are more than were read. */
export type ChannelUploads = { videos: { id: string; title: string; seconds: number | null }[]; complete: boolean }

/** A clip about to be uploaded. `seconds` is null when the finished length cannot be told in advance. */
export type PlannedClip = { id: number; title: string; seconds: number | null; footage: Footage | null }

export type Duplicate = {
  /** 'same' is as good as certain; 'maybe' is worth a look. */
  strength: 'same' | 'maybe'
  destination: Destination; channelId: string
  /** The title and address of the video already there. */
  title: string; url: string
  reason: string
}

export const UPLOAD_HISTORY_KEY = 'minividcut.upload-history'
/** The most uploads remembered. The oldest are forgotten first. */
export const HISTORY_LIMIT = 2000

const DESTINATIONS: readonly string[] = ['youtube', 'tiktok', 'facebook', 'instagram']
/** Two clips sharing this much of their footage are the same clip. */
const SAME_SHARE = 0.8
/** One clip sharing this much of the other is partly the same. */
const PART_SHARE = 0.5
/** YouTube gives lengths in whole seconds. */
const LENGTH_SLACK = 1.5
/** A video only just uploaded may not be in the channel's list yet. */
const LISTING_DELAY = 60 * 60_000

const round = (value: number) => Math.round(value * 100) / 100

export function footageOf(source: { name: string; bytes?: number; duration: number }, ranges: readonly { start: number; end: number }[]): Footage {
  return {
    name: source.name.slice(0, 260), bytes: source.bytes ?? 0, duration: round(source.duration),
    ranges: ranges.slice(0, 500).map(range => [round(range.start), round(range.end)]),
  }
}

/** Reads footage kept in storage, or undefined when it is missing or damaged. */
export function readFootage(value: unknown): Footage | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { name, bytes, duration, ranges } = value as Record<string, unknown>
  const number = (item: unknown) => typeof item === 'number' && Number.isFinite(item) && item >= 0
  if (typeof name !== 'string' || name.length > 260 || !number(bytes) || !number(duration)) return undefined
  if (!Array.isArray(ranges) || !ranges.length || ranges.length > 500) return undefined
  if (!ranges.every(range => Array.isArray(range) && range.length === 2 && range.every(number) && range[1] > range[0])) return undefined
  return { name, bytes: bytes as number, duration: duration as number, ranges: ranges as [number, number][] }
}

export function readHistory(raw: string | null): UploadRecord[] {
  let list: unknown
  try { list = JSON.parse(raw ?? '') } catch { return [] }
  if (!Array.isArray(list)) return []
  const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
  return list.slice(-HISTORY_LIMIT).flatMap(entry => {
    if (!entry || typeof entry !== 'object') return []
    const { destination, channelId, videoId, url, title, at, footage } = entry as Record<string, unknown>
    if (!DESTINATIONS.includes(destination as string) || !text(channelId, 64) || !text(videoId, 64) || !text(url, 200) || !text(title, 200) || !text(at, 40)) return []
    const part = readFootage(footage)
    return [{ destination: destination as Destination, channelId, videoId, url, title, at, ...(part ? { footage: part } : {}) }]
  })
}

/** The history with one more upload in it. */
export function addUpload(history: readonly UploadRecord[], record: UploadRecord, limit = HISTORY_LIMIT): UploadRecord[] {
  const others = history.filter(item => !(item.destination === record.destination && item.channelId === record.channelId && item.videoId === record.videoId))
  return [...others, record].slice(-limit)
}

/** A title reduced to what a person would call the same: case, punctuation, emoji and hashtags do not count. */
export function normalizeTitle(title: string): string {
  const plain = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  const full = Array.from(title.normalize('NFKC').toLowerCase()).slice(0, 100).join('')
  return plain(full.replace(/#[\p{L}\p{M}\p{N}_]+/gu, ' ')) || plain(full)
}

/** How alike two normalized titles are, by the words they share: 0 to 1. */
function wordsAlike(first: string, second: string): number {
  const a = new Set(first.split(' '))
  const b = new Set(second.split(' '))
  // Two or three words shared by chance say nothing.
  if (a.size < 4 || b.size < 4) return 0
  const shared = [...a].filter(word => b.has(word)).length
  return (2 * shared) / (a.size + b.size)
}

/** The same source video, even if it was renamed, moved or downloaded again. */
function sameSource(first: Footage, second: Footage): boolean {
  if (Math.abs(first.duration - second.duration) > 1) return false
  return first.name.toLowerCase() === second.name.toLowerCase() || (first.bytes > 0 && first.bytes === second.bytes)
}

function length(ranges: Footage['ranges']) {
  return ranges.reduce((total, [start, end]) => total + end - start, 0)
}

/** How much footage two clips from one video share, as a part of the longer and of the shorter. */
function overlap(first: Footage, second: Footage) {
  let shared = 0
  for (const [start, end] of first.ranges) {
    for (const [from, to] of second.ranges) shared += Math.max(0, Math.min(end, to) - Math.max(start, from))
  }
  const a = length(first.ranges)
  const b = length(second.ranges)
  return { ofLonger: shared / Math.max(a, b, 0.001), ofShorter: shared / Math.max(Math.min(a, b), 0.001) }
}

const rank = (item: Duplicate) => item.strength === 'same' ? 0 : 1

/**
 * For each clip, the videos already on the chosen accounts that look like it, the
 * most certain first. Clips with none are left out.
 */
export function findDuplicates({ clips, targets, history, uploads, now }: {
  clips: readonly PlannedClip[]
  targets: readonly { destination: Destination; channelId: string }[]
  history: readonly UploadRecord[]
  /** What each YouTube channel holds. A channel that could not be read is left out. */
  uploads: ReadonlyMap<string, ChannelUploads>
  now: number
}): Map<number, Duplicate[]> {
  const result = new Map<number, Duplicate[]>()
  for (const clip of clips) {
    const found: Duplicate[] = []
    const wanted = normalizeTitle(clip.title)
    for (const { destination, channelId } of targets) {
      const listing = destination === 'youtube' ? uploads.get(channelId) : undefined
      const onChannel = new Map((listing?.videos ?? []).map(video => [video.id, video]))
      const matches = new Map<string, Duplicate>()
      /** Videos this PC knows were cut from another part of the same source. */
      const otherFootage = new Set<string>()
      const note = (videoId: string, match: Omit<Duplicate, 'destination' | 'channelId'>) => {
        const known = matches.get(videoId)
        if (!known || rank({ ...match, destination, channelId }) < rank(known)) matches.set(videoId, { ...match, destination, channelId })
      }

      for (const record of history) {
        if (record.destination !== destination || record.channelId !== channelId) continue
        const video = onChannel.get(record.videoId)
        // Deleted from the channel since: uploading it again is not a duplicate.
        if (listing?.complete && !video && now - Date.parse(record.at) > LISTING_DELAY) continue
        const match = { title: video?.title || record.title, url: record.url }
        if (clip.footage && record.footage && sameSource(clip.footage, record.footage)) {
          const shared = overlap(clip.footage, record.footage)
          if (shared.ofLonger >= SAME_SHARE) { note(record.videoId, { ...match, strength: 'same', reason: 'the same part of this video' }); continue }
          if (shared.ofShorter >= PART_SHARE) { note(record.videoId, { ...match, strength: 'maybe', reason: 'some of the same footage' }); continue }
          otherFootage.add(record.videoId)
        }
        if (wanted && normalizeTitle(record.title) === wanted) note(record.videoId, { ...match, strength: 'maybe', reason: 'the same title' })
      }

      for (const video of onChannel.values()) {
        const title = normalizeTitle(video.title)
        if (!wanted || !title) continue
        const match = { title: video.title, url: `https://youtu.be/${video.id}` }
        const lengthMatches = clip.seconds !== null && video.seconds !== null && Math.abs(clip.seconds - video.seconds) <= LENGTH_SLACK
        if (title === wanted) {
          note(video.id, lengthMatches && !otherFootage.has(video.id)
            ? { ...match, strength: 'same', reason: 'the same title and length' }
            : { ...match, strength: 'maybe', reason: 'the same title' })
        } else if (lengthMatches && !otherFootage.has(video.id) && wordsAlike(wanted, title) >= 0.75) {
          note(video.id, { ...match, strength: 'maybe', reason: 'a similar title and the same length' })
        }
      }

      found.push(...matches.values())
    }
    if (found.length) result.set(clip.id, found.sort((a, b) => rank(a) - rank(b)))
  }
  return result
}

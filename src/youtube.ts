// What the interface knows about connected YouTube channels. The channels and
// their sign-ins live in the app (see src-tauri/src/youtube); this only holds
// the shapes and the plain-language messages, so it stays easy to test.

import type { Destination } from './preferences'

export type YouTubeChannel = {
  id: string
  title: string
  /** The @handle, when the channel has one. */
  handle: string | null
  /** A small picture as a data URL. */
  avatar: string | null
  /** Whether MiniVidCut may also go live on it. Missing for a channel connected before that existed. */
  live?: boolean
}

export type YouTubeStatus = {
  /** False when this build has no Google credentials, so nothing can be connected. */
  configured: boolean
  channels: YouTubeChannel[]
}

/** Sentinel errors sent by the app. */
export const YOUTUBE_RECONNECT = 'reconnect'
export const YOUTUBE_CANCELED = 'canceled'
/** MiniVidCut's daily allowance of YouTube uploads has run out. */
export const YOUTUBE_QUOTA = 'quota'
/** The clip being uploaded while it was made can no longer be read that way (its export started over or failed). */
export const YOUTUBE_STREAM_LOST = 'stream-lost'

/** Nobody answered. The upload is sent again by itself. */
export const UPLOAD_OFFLINE = 'offline'

export const EMPTY_YOUTUBE: YouTubeStatus = { configured: false, channels: [] }

const FALLBACK = 'Couldn’t reach YouTube. Check your connection and try again.'

/** The text to show for an error, or an empty string when nothing should show. */
export function youtubeMessage(error: unknown): string {
  if (typeof error !== 'string') return FALLBACK
  const text = error.trim()
  if (text === YOUTUBE_CANCELED) return ''
  if (text === YOUTUBE_QUOTA) return 'YouTube’s daily upload limit for MiniVidCut has been reached. Uploads are on hold and go on by themselves when it lifts.'
  if (text === YOUTUBE_RECONNECT) return 'The sign-in for this channel stopped working. Connect it again.'
  return text ? text.slice(0, 300) : FALLBACK
}

const TIKTOK_FALLBACK = 'Couldn’t reach TikTok. Check your connection and try again.'

/** The text to show for an error, or an empty string when nothing should show. */
export function tiktokMessage(error: unknown): string {
  if (typeof error !== 'string') return TIKTOK_FALLBACK
  const text = error.trim()
  if (text === 'canceled') return ''
  if (text === 'quota') return 'TikTok only lets a few videos wait in your inbox at once. Post or delete some in TikTok, then try again.'
  if (text === 'reconnect') return 'The sign-in for this TikTok account stopped working. Connect it again.'
  return text ? text.slice(0, 300) : TIKTOK_FALLBACK
}

const META_NAME = { facebook: 'Facebook', instagram: 'Instagram' } as const

/** The text to show for an error from Facebook or Instagram, or an empty string when nothing should show. */
export function metaMessage(error: unknown, destination: 'facebook' | 'instagram' = 'facebook'): string {
  const name = META_NAME[destination]
  if (typeof error !== 'string') return `Couldn’t reach ${name}. Check your connection and try again.`
  const text = error.trim()
  if (text === 'canceled') return ''
  if (text === 'quota') return `${name} has reached the daily limit for posting from apps on this account. Uploads there are on hold and go on by themselves when it lifts.`
  if (text === 'reconnect') return `The Facebook sign-in for this ${name} account stopped working. Connect it again in Settings.`
  return text ? text.slice(0, 300) : `Couldn’t reach ${name}. Check your connection and try again.`
}

/** How an upload ended badly: stopped by the user, needs a new sign-in, or failed with a reason. */
export type UploadFailure = { kind: 'canceled' } | { kind: 'streamLost' } | { kind: 'reconnect'; message: string } | { kind: 'quota'; message: string } | { kind: 'offline'; message: string } | { kind: 'failed'; message: string }

export function uploadFailure(error: unknown, destination: Destination = 'youtube'): UploadFailure {
  if (typeof error === 'string' && error.trim() === YOUTUBE_CANCELED) return { kind: 'canceled' }
  if (typeof error === 'string' && error.trim() === YOUTUBE_STREAM_LOST) return { kind: 'streamLost' }
  if (typeof error === 'string' && error.trim() === UPLOAD_OFFLINE) {
    const name = destination === 'youtube' ? 'YouTube' : destination === 'tiktok' ? 'TikTok' : META_NAME[destination]
    return { kind: 'offline', message: `No connection to ${name}. It’s sent again by itself when the connection is back.` }
  }
  const message = destination === 'tiktok' ? tiktokMessage(error)
    : destination === 'facebook' || destination === 'instagram' ? metaMessage(error, destination) : youtubeMessage(error)
  const code = typeof error === 'string' ? error.trim() : ''
  if (code === YOUTUBE_RECONNECT) return { kind: 'reconnect', message }
  return code === YOUTUBE_QUOTA ? { kind: 'quota', message } : { kind: 'failed', message }
}

/** Adds a channel, or replaces it when it was connected already. */
export function upsertChannel(channels: readonly YouTubeChannel[], channel: YouTubeChannel): YouTubeChannel[] {
  const known = channels.some(item => item.id === channel.id)
  return known ? channels.map(item => item.id === channel.id ? channel : item) : [...channels, channel]
}

export function removeChannel(channels: readonly YouTubeChannel[], id: string): YouTubeChannel[] {
  return channels.filter(channel => channel.id !== id)
}

/** One letter for a channel with no picture. */
export function channelInitial(channel: Pick<YouTubeChannel, 'title'>): string {
  const letter = Array.from(channel.title.trim())[0]
  return letter ? letter.toUpperCase() : '?'
}

/** Name and handle for lists, e.g. "Moon Tours · @moontours". */
export function channelLabel(channel: Pick<YouTubeChannel, 'title' | 'handle'>): string {
  return channel.handle ? `${channel.title} · ${channel.handle}` : channel.title
}

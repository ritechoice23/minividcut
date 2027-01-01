import type { YouTubeChannel } from '../youtube'
import type { ChannelDraft } from './live-draft'
import type { Destination, LiveDetails, LiveState } from './types'
import { clockLabel } from './studio.ts'

/** Megabits a second, as an upload test would say it. */
export function megabits(kilobits: number) {
  const value = kilobits / 1000
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} Mbps`
}

/** What the destinations that are on will take from the upload, said before going live. */
export function uploadNeeded(live: LiveState) {
  const count = live.destinations.filter(destination => destination.on).length
  if (!count) return null
  return `${count === 1 ? 'One destination needs' : `${count} destinations need`} about ${megabits(live.needed)} of upload. Each one is sent its own copy.`
}

/** A row's state in words. */
export function linkLabel(destination: Destination, streaming: boolean) {
  switch (destination.state) {
    case 'connecting': return 'Connecting…'
    case 'live': return `Live · ${clockLabel(destination.seconds)}`
    case 'retrying': return `${destination.message ?? 'Reconnecting.'} Next try in ${Math.max(1, Math.ceil(destination.retryIn))} s.`
    // Still switched on, so say how to try again.
    case 'failed': return `${destination.message ?? 'Stopped.'}${destination.on && streaming ? ' Switch it off and on to try again.' : ''}`
    default: return destination.on ? (streaming ? 'Starting…' : 'Ready') : 'Off'
  }
}

/** A destination that is losing frames is a slow upload, said plainly. */
export function behind(destination: Destination) {
  return destination.state === 'live' && destination.dropped > 0
    ? `${destination.dropped} ${destination.dropped === 1 ? 'frame' : 'frames'} skipped: the upload is not keeping up.`
    : null
}

/** How many destinations Go live will start. */
export const chosen = (live: LiveState) => live.destinations.filter(destination => destination.on).length

/** A link that carries its key (`rtmp://host/app/key`) taken apart, or null when it has none. */
export function splitLink(text: string) {
  const match = /^(rtmps?:\/\/[^/\s]+\/[^/\s]+)\/(\S+)$/i.exec(text.trim())
  return match ? { url: match[1], key: match[2] } : null
}

/** The one link the engine takes, from a server URL and a key kept apart. */
export const joinLink = (url: string, key: string) => `${url.trim().replace(/\/+$/, '')}/${key.trim()}`

/** The connected channels as the Add form lists them. */
export function channelRows(channels: readonly YouTubeChannel[], destinations: readonly Destination[], chosen: readonly string[]) {
  return channels.map(channel => ({ channel, added: destinations.some(item => item.channel === channel.id), chosen: chosen.includes(channel.id) }))
}

export const addLabel = (count: number) => count > 1 ? `Add ${count} channels` : 'Add channel'

/** What still has to be filled in, or null. */
export function draftProblem(draft: ChannelDraft) {
  if (draft.editing === null && !draft.channels.length) return 'Choose at least one channel.'
  if (!draft.title.trim()) return 'Give the stream a title.'
  if (/[<>]/.test(draft.title + draft.description)) return 'YouTube does not allow < or > in a title or description.'
  return null
}

export const draftDetails = ({ title, description, privacy, madeForKids }: ChannelDraft): LiveDetails =>
  ({ title: title.trim(), description: description.trim(), privacy, madeForKids })

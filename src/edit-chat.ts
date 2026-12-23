// The AI chat of each edit, kept on this computer: what was asked, answered and done, and what the
// assistant needs to go on from there after the app was closed. The edits themselves are not in it.

import type { LogEntry } from './agent-tools/log.ts'
import type { Job } from './agent-tools/work.ts'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
const PREFIX = 'minividcut.edit-chat.v1:'
const MAX_LINES = 160
const MAX_TEXT = 6000
const MAX_CHATS = 80

/** A finished request, as it is shown later. */
export type PastCard = {
  label: string
  status: 'done' | 'failed' | 'stopped'
  /** Who worked on it. */
  who: string
  reply: string
  note?: string
  error?: string
  log?: LogEntry[]
  changes: { label: string; detail?: string }[]
  length?: readonly [number, number]
  seconds?: number
}
export type PastLine = { who: 'me' | 'ai' | 'note'; text: string } | { card: PastCard }
export type Turn = { request: string; reply: string; steps: string[] }
export type Chat = { at: number; lines: PastLine[]; turns: Turn[]; planned?: Job }

const short = (text: string) => text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text
const isText = (value: unknown): value is string => typeof value === 'string'
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

const trimLine = (line: PastLine): PastLine => 'card' in line
  ? { card: { ...line.card, reply: short(line.card.reply), log: line.card.log?.slice(-80).map(({ kind, text }) => ({ kind, text: text.slice(0, 1200) })), changes: line.card.changes.slice(0, 200) } }
  : { who: line.who, text: short(line.text) }

function readLine(value: unknown): PastLine[] {
  if (!isRecord(value)) return []
  if ((value.who === 'me' || value.who === 'ai' || value.who === 'note') && isText(value.text)) return [{ who: value.who, text: value.text }]
  const card = value.card
  if (!isRecord(card) || !isText(card.label) || !isText(card.reply)) return []
  const length = card.length
  return [{ card: {
    label: card.label, reply: card.reply, who: isText(card.who) ? card.who : '',
    status: card.status === 'failed' || card.status === 'stopped' ? card.status : 'done',
    changes: Array.isArray(card.changes) ? card.changes.flatMap(change => isRecord(change) && isText(change.label) ? [{ label: change.label, ...(isText(change.detail) ? { detail: change.detail } : {}) }] : []) : [],
    ...(isText(card.note) ? { note: card.note } : {}), ...(isText(card.error) ? { error: card.error } : {}),
    ...(typeof card.seconds === 'number' ? { seconds: card.seconds } : {}),
    ...(Array.isArray(length) && length.length === 2 && length.every(entry => typeof entry === 'number') ? { length: [length[0], length[1]] as const } : {}),
    ...(Array.isArray(card.log) ? { log: card.log.flatMap((entry): LogEntry[] => isRecord(entry) && isText(entry.text) && (entry.kind === 'say' || entry.kind === 'look' || entry.kind === 'change') ? [{ kind: entry.kind, text: entry.text }] : []) } : {}),
  } }]
}

const JOBS: readonly unknown[] = ['finish', 'thorough', 'several', 'review'] satisfies Job[]

export function readChat(store: Store, edit: string): Chat {
  let value: unknown
  try { value = JSON.parse(store.getItem(PREFIX + edit) ?? 'null') } catch { /* unreadable: start afresh */ }
  if (!isRecord(value)) return { at: 0, lines: [], turns: [] }
  return {
    at: typeof value.at === 'number' ? value.at : 0,
    lines: Array.isArray(value.lines) ? value.lines.flatMap(readLine) : [],
    turns: Array.isArray(value.turns) ? value.turns.flatMap(turn => isRecord(turn) && isText(turn.request) && isText(turn.reply) ? [{ request: turn.request, reply: turn.reply, steps: Array.isArray(turn.steps) ? turn.steps.filter(isText) : [] }] : []) : [],
    ...(JOBS.includes(value.planned) ? { planned: value.planned as Job } : {}),
  }
}

/** The kept chats, the one used longest ago first. */
function kept(store: Store) {
  const found: { key: string; at: number }[] = []
  for (let at = 0; at < store.length; at++) {
    const key = store.key(at)
    if (key?.startsWith(PREFIX)) found.push({ key, at: readChat(store, key.slice(PREFIX.length)).at })
  }
  return found.sort((a, b) => a.at - b.at)
}

export function saveChat(store: Store, edit: string, chat: Chat) {
  const key = PREFIX + edit
  if (!chat.lines.length) { store.removeItem(key); return }
  const text = JSON.stringify({ ...chat, lines: chat.lines.slice(-MAX_LINES).map(trimLine), turns: chat.turns.slice(-6).map(turn => ({ ...turn, reply: short(turn.reply), steps: turn.steps.slice(0, 60) })) })
  if (store.getItem(key) === null) for (const old of kept(store).slice(0, -(MAX_CHATS - 1))) store.removeItem(old.key)
  for (;;) {
    try { store.setItem(key, text); return } catch {
      // Out of room: the chat used longest ago makes way. The open one is never given up for another.
      const oldest = kept(store).find(entry => entry.key !== key)
      if (!oldest) return
      store.removeItem(oldest.key)
    }
  }
}
export const forgetChat = (store: Store, edit: string) => store.removeItem(PREFIX + edit)

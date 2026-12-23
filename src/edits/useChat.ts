import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { readChat, saveChat, type Chat, type PastCard, type PastLine, type Turn } from '../edit-chat.ts'
import type { Job } from '../agent-tools/work.ts'

/** A line of the chat: something said, a request of this session, or one from before the app was opened. */
export type Entry = { id: number; who: 'me' | 'ai' | 'note'; text: string } | { id: number; job: number } | { id: number; card: PastCard }

const SAVE_AFTER = 700
const MAX_ENTRIES = 240

/**
 * The chat of one edit. It is read back when the edit opens and saved a moment after anything in it
 * changes, so closing or reloading the app takes nothing away.
 */
export function useChat(edit: string, cardOf: (job: number) => PastCard | undefined, changing: unknown) {
  const [past] = useState(() => readChat(localStorage, edit))
  const next = useRef(1)
  const [feed, setFeed] = useState<Entry[]>(() => past.lines.map(line => ({ ...line, id: next.current++ })))
  /** The conversation so far, for an assistant that starts afresh. */
  const turns = useRef<Turn[]>([...past.turns])
  /** A plan was just shown, and “go” starts it. */
  const planned = useRef<Job | undefined>(past.planned)

  const say = (who: 'me' | 'ai' | 'note', text: string) => setFeed(entries => [...entries.slice(-MAX_ENTRIES), { id: next.current++, who, text }])
  const track = (job: number) => setFeed(entries => [...entries.slice(-MAX_ENTRIES), { id: next.current++, job }])
  const clear = () => { turns.current = []; planned.current = undefined; setFeed([]) }

  const save = () => {
    const lines = feed.flatMap((entry): PastLine[] => {
      if ('job' in entry) { const card = cardOf(entry.job); return card ? [{ card }] : [] }
      return 'card' in entry ? [{ card: entry.card }] : [{ who: entry.who, text: entry.text }]
    })
    const chat: Chat = { at: Date.now(), lines, turns: turns.current, ...(planned.current ? { planned: planned.current } : {}) }
    saveChat(localStorage, edit, chat)
  }
  const latest = useRef(save)
  latest.current = save
  const timer = useRef(0)
  const touched = useRef(false)
  useEffect(() => {
    // The chat as it was read back needs no saving, and an edit nobody talked about has none.
    if (!touched.current) { touched.current = true; return }
    if (!timer.current) timer.current = window.setTimeout(() => { timer.current = 0; latest.current() }, SAVE_AFTER)
  }, [feed, changing])
  useEffect(() => {
    const now = () => { if (timer.current) { clearTimeout(timer.current); timer.current = 0; latest.current() } }
    window.addEventListener('pagehide', now)
    return () => { window.removeEventListener('pagehide', now); now() }
  }, [])
  return { feed, say, track, clear, turns, planned }
}

/** Keeps the newest line in view while it grows, until the person scrolls up to read. */
export function useStickToEnd(box: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>) {
  const [away, setAway] = useState(false)
  const held = useRef(true)
  const toEnd = useCallback(() => {
    held.current = true
    setAway(false)
    const element = box.current
    if (element) element.scrollTop = element.scrollHeight
  }, [box])
  useEffect(() => {
    const element = box.current
    const inside = content.current
    if (!element || !inside) return
    const scrolled = () => {
      const near = element.scrollHeight - element.scrollTop - element.clientHeight < 48
      held.current = near
      setAway(!near)
    }
    const grown = new ResizeObserver(() => { if (held.current) element.scrollTop = element.scrollHeight })
    grown.observe(inside)
    grown.observe(element)
    element.addEventListener('scroll', scrolled, { passive: true })
    return () => { grown.disconnect(); element.removeEventListener('scroll', scrolled) }
  }, [box, content])
  return { away, toEnd }
}

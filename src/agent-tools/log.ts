// What an assistant said and did during one request, in the order it happened, so the chat can
// show the work as it goes and still tell the story afterwards.

/** Something it said, or something it did: a look at the edit, or a change to it. */
export type LogEntry = { kind: 'say'; text: string } | { kind: 'look' | 'change'; text: string; now?: true }

export function createLog() {
  let entries: LogEntry[] = []
  /** Entries still being worked on, by the number of their call. */
  const open = new Map<number, LogEntry>()
  const swap = (old: LogEntry, next?: LogEntry) => { entries = entries.flatMap(entry => entry === old ? next ? [next] : [] : [entry]) }
  return {
    get entries(): readonly LogEntry[] { return entries },
    said(text: string) {
      const last = entries.at(-1)
      if (last?.kind === 'say') swap(last, { kind: 'say', text: last.text + text })
      else if (text.trim()) entries = [...entries, { kind: 'say', text: text.trimStart() }]
    },
    /** It begins a message, or begins it again: then what it had said of it goes. */
    restart() { const last = entries.at(-1); if (last?.kind === 'say') swap(last) },
    began(call: number, text: string) {
      const entry: LogEntry = { kind: 'look', text: text.replace(/…$/, ''), now: true }
      open.set(call, entry)
      entries = [...entries, entry]
    },
    /** `change` is what it changed, if it did. A step that failed is tried another way, so it is not listed. */
    ended(call: number, { change, failed }: { change?: string; failed?: boolean }) {
      const entry = open.get(call)
      if (!entry) return
      open.delete(call)
      swap(entry, failed ? undefined : change ? { kind: 'change', text: change } : { kind: 'look', text: entry.text })
    },
  }
}

/** The same look several times in a row is one line. */
export const tidyLog = (entries: readonly LogEntry[]): LogEntry[] =>
  entries.filter((entry, at) => entry.kind !== 'look' || entry.now || entries[at + 1]?.kind !== 'look' || entries[at + 1].text !== entry.text)

/** The story so far, and the message being written at the end of it. */
export function splitLog(entries: readonly LogEntry[]): { before: LogEntry[]; saying: string } {
  const last = entries.at(-1)
  return last?.kind === 'say' ? { before: tidyLog(entries.slice(0, -1)), saying: last.text } : { before: tidyLog(entries), saying: '' }
}

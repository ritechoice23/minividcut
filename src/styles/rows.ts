// Where words break: into rows that are about as wide as each other, and into captions that end
// where a speaker would pause. Captions and cards both use it.

export type Spoken = { text: string; start: number; end: number }

/** Words that belong to what follows them, so a row or a caption should not end with one. */
const LEANS = new Set('a an the this that these those my your his her its our their to of in on at by for from with into as and or but nor so if than is are was were be been am will would shall should can could may might must has have had do does did not no very every each who which i you he she it we they'.split(' '))
const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
export const leans = (text: string) => LEANS.has(bare(text)) && !/[.,;:!?…)”"]$/.test(text.trim())

/**
 * The row of each word when none may be wider than `room`: as few rows as can be, as even as can be,
 * and not ending on a word that leans on the next. `starts` are words that begin a row whatever it costs.
 * With `breathe`, as for a verse, a comma or a full stop ends a row even when that takes another one.
 */
export function balanceRows(words: readonly { wide: number; text: string }[], space: number, room: number, starts: ReadonlySet<number> = new Set(), breathe = false): number[] {
  const n = words.length
  if (!n) return []
  const before = [0]
  for (const word of words) before.push(before.at(-1)! + word.wide)
  const width = (from: number, to: number) => before[to] - before[from] + space * (to - from - 1)
  const total = width(0, n)
  /** The cheapest way to set the words from here on, fewest rows first. */
  const best: { rows: number; cost: number; to: number }[] = Array(n + 1)
  best[n] = { rows: 0, cost: 0, to: n }
  const fewest: number[] = Array(n + 1).fill(0)
  for (let from = n - 1; from >= 0; from--) {
    fewest[from] = Infinity
    for (let to = from + 1; to <= n; to++) {
      if (to > from + 1 && (width(from, to) > room * 1.0001 || starts.has(to - 1))) break
      fewest[from] = Math.min(fewest[from], 1 + fewest[to])
    }
  }
  const even = breathe ? Math.min(room * 0.76, total) : Math.min(room, total / fewest[0])
  const stops = words.map(word => /[.!?;:,]["”’)]*$/.test(word.text))
  for (let from = n - 1; from >= 0; from--) {
    best[from] = { rows: Infinity, cost: Infinity, to: n }
    for (let to = from + 1; to <= n; to++) {
      if (to > from + 1 && (width(from, to) > room * 1.0001 || starts.has(to - 1))) break
      const rest = best[to], rows = rest.rows + 1
      const off = (width(from, to) - even) / room
      const cost = rest.cost + off * off + (to < n && leans(words[to - 1].text) ? 0.05 : 0) + (to < n && stops[to - 1] ? -0.03 : 0)
        + (breathe ? 0.03 + stops.slice(from, to - 1).filter(Boolean).length * 0.3 : 0)
      if (breathe ? cost < best[from].cost : rows < best[from].rows || (rows === best[from].rows && cost < best[from].cost)) best[from] = { rows, cost, to }
    }
  }
  const row: number[] = []
  for (let at = 0, line = 0; at < n; at = best[at].to, line++) for (let word = at; word < best[at].to; word++) row.push(line)
  return row
}

/**
 * Takes spoken words apart into captions of at most `most`, ending at a full stop, a pause or a comma
 * where there is one. Returns how many words each has.
 */
export function phrases(words: readonly Spoken[], most: number): number[] {
  const n = words.length
  const best: { cost: number; size: number }[] = Array(n + 1)
  best[n] = { cost: 0, size: 0 }
  const ends = (at: number) => {
    const text = words[at].text.trim(), gap = at + 1 < n ? words[at + 1].start - words[at].end : 1
    return /[.!?…]["”’)]*$/.test(text) ? -4 : gap > 0.45 ? -3 : /[,;:]["”’)]*$/.test(text) ? -1.6 : leans(text) ? 1.6 : 0
  }
  for (let from = n - 1; from >= 0; from--) {
    best[from] = { cost: Infinity, size: 1 }
    for (let size = 1; size <= most && from + size <= n; size++) {
      // A sentence never ends inside a caption, and neither does a long pause fall in one.
      if (size > 1 && ends(from + size - 2) <= -3) break
      const short = size / most
      const cost = best[from + size].cost + 1 + (1 - short) ** 2 * 1.4 + (size === 1 ? 0.8 : 0) + ends(from + size - 1)
      if (cost < best[from].cost) best[from] = { cost, size }
    }
  }
  const sizes: number[] = []
  for (let at = 0; at < n; at += best[at].size) sizes.push(best[at].size)
  return sizes
}

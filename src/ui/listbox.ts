/** The parts of a drop-down that can be reasoned about without a window. */

/** Roughly one row, used to decide which way the list opens. */
export const ROW = 34
export const LIST_LIMIT = 330
const EDGE = 12
const GAP = 6

export type Box = { left: number; top: number; bottom: number; width: number }
export type Viewport = { width: number; height: number }

/** Where the list goes: below the button when it fits, otherwise on whichever side has more room. */
export function listPlace(box: Box, count: number, view: Viewport, width?: number) {
  const below = view.height - box.bottom - EDGE
  const above = box.top - EDGE
  const wanted = Math.min(count * ROW + 10, LIST_LIMIT)
  const up = below < wanted && above > below
  const maxWidth = Math.max(box.width, 300)
  // Only the width the list really takes decides how far it must be pulled back from the edge,
  // so a short list under a button near the edge still lines up with that button.
  const drawn = Math.min(maxWidth, Math.max(box.width, width ?? maxWidth))
  return {
    up,
    left: Math.round(Math.min(Math.max(EDGE, box.left), Math.max(EDGE, view.width - drawn - EDGE))),
    minWidth: Math.round(box.width),
    maxWidth: Math.round(maxWidth),
    maxHeight: Math.max(ROW * 2, Math.min(up ? above : below, LIST_LIMIT)),
    offset: Math.round(up ? view.height - box.top + GAP : box.bottom + GAP),
  }
}

/** Where Up, Down, Home and End move to. `null` means this key is not one of them. */
export function nextActive(key: string, active: number, count: number): number | null {
  const last = count - 1
  if (key === 'Home') return 0
  if (key === 'End') return Math.max(0, last)
  const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0
  if (!step) return null
  return Math.min(Math.max(0, last), Math.max(0, active + step))
}

/** True for a key that should start typing a name rather than do anything else. */
export const isTyping = (key: string, modified: boolean) => !modified && key.length === 1 && key !== ' '

/** What the letters typed so far add up to. Pausing starts a new word. */
export function typedText(held: { text: string; at: number }, key: string, now: number, within = 700) {
  return { text: (now - held.at < within ? held.text : '') + key.toLowerCase(), at: now }
}

/**
 * The next name starting with `text`, looking after `from` first and wrapping round, so
 * pressing the same letter again moves on to the next match.
 */
export function matching(labels: string[], text: string, from: number): number {
  if (!text) return -1
  const order = Array.from(labels, (label, index) => [label.toLowerCase(), index] as const)
  const start = Math.max(-1, Math.min(from, labels.length - 1)) + 1
  const found = [...order.slice(start), ...order.slice(0, start)].find(([label]) => label.startsWith(text))
  return found ? found[1] : -1
}

// What a move looks like, as a tiny edit of its own: drawn by the renderer that draws real edits, with the
// person's own words, so that choosing a move by its sample cannot disappoint.

import { newEdit, type Item, type TextItem } from './edit-doc.ts'
import { pace } from './edit-ease.ts'
import { partCount } from './edit-motion.ts'
import { moveTimes, newMove, type Part, type Phase } from './edit-moves.ts'
import type { Props } from './edit-properties.ts'
import type { Sample } from './style-sample.ts'

const REST = 0.9
/** The look of an item without anything about its place or its movement. */
function look(item: Item): Item {
  if (item.kind === 'text') {
    const { font, weight, italic, title, sticker, parts } = item.props ?? {}
    const line = item.text.split('\n').find(part => part.trim())?.trim() ?? 'Text'
    const text = line.length > 14 ? line.slice(0, 14).trimEnd() : line
    const props: Props = { ...(font ? { font } : {}), ...(weight ? { weight } : {}), ...(italic ? { italic } : {}), ...(title ? { title } : {}), ...(sticker ? { sticker, ...(parts ? { parts } : {}) } : {}), size: sticker ? 150 : Math.min(130, Math.round(900 / Math.max(5, text.length))) }
    return { id: 'i1', kind: 'text', track: 't1', start: 0, length: 1, text, props } satisfies TextItem
  }
  if (item.kind === 'shape') {
    const grown = 24 / Math.max(item.width, item.height, 1)
    return { ...item, id: 'i1', track: 't1', start: 0, width: item.width * grown, height: item.height * grown, props: {} }
  }
  return { id: 'i1', kind: 'shape', track: 't1', start: 0, length: 1, shape: 'rectangle', width: 44, height: 25, sides: 5, corner: 12, fill: { kind: 'gradient', from: '#7f9d4a', to: '#2d5560', angle: 45 }, props: {} }
}

export function moveSample(item: Item, phase: Phase, kind: string, by?: Part): Sample {
  const base = look(item)
  const move = kind === 'None' ? undefined : { ...newMove(phase, kind), ...(by && by !== 'Whole' ? { by } : {}) }
  const times = move && moveTimes({ [phase]: move }, 1e6, partCount(base))
  const takes = phase === 'loop' ? 0 : times?.[phase].length ?? 0
  const seconds = !move ? 1 : phase === 'loop' ? Math.max(2, move.length * 2) : takes + REST
  const shown = { ...base, length: seconds, props: { ...base.props, ...(move ? { moves: { [phase]: move } } : {}) } } as Item
  // The still shows it about half way in, however the pace gets there.
  let half = 0.5
  if (move && (!move.by || partCount(base)(move.by) === 1)) for (half = 0.02; half < 1 && pace(move.pace, half) < 0.6; half += 0.02);
  const still = !move ? 0.5 : phase === 'loop' ? move.length * 0.25 : phase === 'in' ? takes * half : seconds - takes * half
  return { doc: { ...newEdit({ id: 'move-sample', name: 'Move', now: 0 }), format: 'landscape', items: [shown] }, seconds, still, pictures: new Map() }
}

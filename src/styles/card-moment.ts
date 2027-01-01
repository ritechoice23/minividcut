// A card at one moment: which page of a long text shows, which word is being said, and how the card
// comes and goes. `paint` draws what this works out, and a test can read it without a canvas.

import type { CaptionWord } from '../captions.ts'
import type { EditDocument, TextItem } from '../edit-doc.ts'
import { spokenWords } from '../edit-caption-canvas.ts'
import type { Spoken } from './card-canvas.ts'
import type { CardPlay } from './card-play.ts'
import { cardItem, isVerse, lookOf, rowStarts, type Moment, type ShownCue } from './moments.ts'
import { phrases } from './rows.ts'
import { spotFor } from './place.ts'

type Cue = ShownCue & { card: Moment; words: CaptionWord[] }
export type Shade = { color: string; amount: number; from: 'top' | 'bottom' }

/** The part of a long text that is up at `time`. A page stays until the first word of the next. */
export function cardPage(cue: Cue, page: number, time: number): Cue {
  const words = spokenWords(cue.words)
  // What is written another way than it was said has no pages to turn.
  if (!page || cue.card.shown || words.length <= page) return cue
  let at = 0
  const pages = phrases(words, page).map(size => words.slice(at, at += size))
  let up = 0
  for (const [index, entry] of pages.entries()) if (time >= entry[0].start) up = index
  const shown = pages[up]
  return { ...cue, start: up ? shown[0].start : cue.start, end: pages[up + 1]?.[0].start ?? cue.end, words: shown, text: shown.map(word => word.text).join(' ') }
}

export function cardMoment(doc: EditDocument, whole: Cue, time: number): { item: TextItem; now: TextItem; t: number; alpha: number; spoken: Spoken; shade?: Shade } {
  const look = lookOf(whole.card.as, doc.cards), verse = isVerse(whole.card.as, doc.cards)
  const play: CardPlay = { ...(verse && !look.play?.said ? { said: 'Color' as const } : {}), ...look.play }
  const cue = cardPage(whole, play.page ?? 0, time), item = cardItem(doc, cue, '')
  const arrive = play.arrive ?? (verse ? 'Fade' : 'Pop')
  // Only the whole card fades. A page takes the place of the one before it at once.
  const since = time - whole.start, leaving = whole.end - time
  const comes = Math.min(1, Math.max(0, since / 0.18)), goes = Math.min(1, Math.max(0, leaving / 0.12))
  const grow = arrive === 'Pop' ? 0.86 + 0.14 * (1 - (1 - comes) ** 3) : 1
  const words = spokenWords(cue.words), spot = spotFor(look.place, doc.format)
  // A place counted from the top can still be in the lower half, and the other way round.
  const low = spot.hold.startsWith('top') ? spot.y > (doc.format === 'portrait' ? 70 : 35) : !spot.hold.startsWith('bottom') || spot.y < (doc.format === 'portrait' ? 90 : 50)
  const amount = (play.shade ?? 0) / 100 * (1 - (1 - Math.min(1, Math.max(0, since / 0.7))) ** 3) * Math.min(1, Math.max(0, leaving / 0.3))
  // Words written another way than they were said, such as 2027, do not follow the voice one by one.
  const follows = !cue.card.shown, starts = follows ? rowStarts(doc, whole.words) : undefined
  return {
    item, now: { ...item, props: { ...item.props, scale: 100 * grow } }, t: time - cue.start,
    alpha: arrive === 'None' ? 1 : arrive === 'Reveal' ? 1 : Math.min(comes, goes),
    spoken: {
      play, left: cue.end - time, ...(starts ? { begins: new Set(words.flatMap((word, at) => starts.has(word.start) ? [at] : [])) } : {}),
      lit: word => follows && !!words[word] && time >= words[word].start && time < (words[word + 1]?.start ?? cue.end),
      ahead: word => follows && !!words[word] && time < words[word].start,
    },
    ...(amount > 0 ? { shade: { color: play.shadeColor ?? '#000000', amount, from: low ? 'bottom' as const : 'top' as const } } : {}),
  }
}

/** Darkens the half of the picture a card stands on, softly towards the middle. */
export function drawShade(ctx: CanvasRenderingContext2D, { color, amount, from }: Shade) {
  const { width: w, height: h } = ctx.canvas, edge = from === 'bottom' ? h : 0, inner = from === 'bottom' ? h * 0.5 : h * 0.5
  const across = ctx.createLinearGradient(0, inner, 0, edge)
  const at = (share: number) => color + Math.round(255 * amount * share).toString(16).padStart(2, '0')
  across.addColorStop(0, at(0)); across.addColorStop(0.4, at(0.7)); across.addColorStop(1, at(1))
  ctx.fillStyle = across
  ctx.fillRect(0, Math.min(edge, inner), w, Math.abs(edge - inner))
}

// Caption moments: spoken words that show as a card, such as a verse or a large number, in place of
// the normal caption, and where caption lines break. Both are kept on the edit by the file and the
// second in it where the words are said, so they follow every cut and no other edit changes.

import { trackCaptions, trackWords, wordSource, type EditDocument, type Media, type TextItem } from '../edit-doc.ts'
import type { CaptionCue, CaptionWord } from '../captions.ts'
import { properties, titles, type Props } from '../edit-properties.ts'
import { placeText, readPlace, type Place } from './place.ts'

export const CARD_KINDS = ['word', 'number', 'scripture'] as const
export type CardKind = (typeof CARD_KINDS)[number]
export const CARD_NAMES: Record<CardKind, string> = { word: 'Big word', number: 'Big number', scripture: 'Scripture' }
export const CARD_PLACES = ['top', 'middle', 'bottom'] as const
export type Moment = {
  id: string
  media: string
  start: number
  end: number
  as: CardKind
  /** What stands on the label: the reference of a verse. */
  head?: string
  /** How a word or number is written when it differs from the caption, such as 2027. Never for a verse. */
  shown?: string
  /** Somewhere else than its look puts it. */
  place?: (typeof CARD_PLACES)[number]
}
/** A caption line begins with the word said at this second of the file. */
export type Break = { media: string; at: number }
export type CardLook = { title: string; place: Place; set?: Props }
export type Cards = Partial<Record<CardKind, CardLook>>

export const MAX_MOMENTS = 300
export const MAX_BREAKS = 3000
export const MAX_HEAD = 80
const MAX_SHOWN = 60
/** How long a card stays after its last word, when nothing else is said. */
const HOLD = 0.6

export const CARDS: Record<CardKind, CardLook> = {
  word: { title: 'Big word', place: { hold: 'bottom', x: 0, y: 16, size: 16, wide: { y: 4 } } },
  number: { title: 'Big number', place: { hold: 'bottom', x: 0, y: 14, size: 28, wide: { y: 2 } } },
  scripture: { title: 'Scripture', place: { hold: 'bottom', x: 0, y: 14, size: 7, wide: { y: 2, size: 6 } } },
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const line = (value: unknown, most: number) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : ''
const LETTERS = ['font', 'weight', 'italic', 'color', 'boxColor', 'boxOpacity', 'tracking', 'outline', 'outlineColor']

/** The look of each kind of card, with only what can be used. `left` is called for anything that was dropped. */
export function readCards(raw: unknown, left: () => void = () => {}): Cards | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const cards: Cards = {}
  for (const [kind, entry] of Object.entries(raw)) {
    const { title, place: at, set } = (entry ?? {}) as Record<string, unknown>
    const place = readPlace(at)
    if (!CARD_KINDS.includes(kind as CardKind) || typeof title !== 'string' || !titles.includes(title) || !place) { left(); continue }
    const kept: Props = {}
    if (set && typeof set === 'object') for (const [key, value] of Object.entries(set)) try { if (!LETTERS.includes(key)) throw Error('Not a setting of it'); Object.assign(kept, properties({ [key]: value })) } catch { left() }
    cards[kind as CardKind] = { title, place, ...(Object.keys(kept).length ? { set: kept } : {}) }
  }
  return Object.keys(cards).length ? cards : undefined
}
export function readMoments(raw: unknown, media: ReadonlyMap<string, Media>): Moment[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const list: Moment[] = []
  for (const entry of raw.slice(0, MAX_MOMENTS)) {
    const m = (entry ?? {}) as Record<string, unknown>
    if (typeof m.id !== 'string' || !/^w\d{1,9}$/.test(m.id) || list.some(other => other.id === m.id) || typeof m.media !== 'string' || !media.has(m.media)) continue
    if (!finite(m.start) || !finite(m.end) || m.start < 0 || m.end <= m.start || !CARD_KINDS.includes(m.as as CardKind)) continue
    const head = line(m.head, MAX_HEAD), shown = line(m.shown, MAX_SHOWN)
    list.push({
      id: m.id, media: m.media, start: m.start, end: m.end, as: m.as as CardKind, ...(head ? { head } : {}), ...(shown && m.as !== 'scripture' ? { shown } : {}),
      ...((CARD_PLACES as readonly unknown[]).includes(m.place) ? { place: m.place as Moment['place'] } : {}),
    })
  }
  return list.length ? list : undefined
}
export function readBreaks(raw: unknown, media: ReadonlyMap<string, Media>): Break[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const list = raw.slice(0, MAX_BREAKS).flatMap((entry): Break[] => {
    const b = (entry ?? {}) as Record<string, unknown>
    return typeof b.media === 'string' && media.has(b.media) && finite(b.at) && b.at >= 0 ? [{ media: b.media, at: b.at }] : []
  })
  return list.length ? list : undefined
}

type Said = { media: string; start: number; end: number }
const near = (a: number, b: number) => Math.abs(a - b) < 0.005
const covers = (moment: Moment, said: Said) => moment.media === said.media && (said.start + said.end) / 2 >= moment.start && (said.start + said.end) / 2 <= moment.end
export const momentOf = (doc: Pick<EditDocument, 'moments'>, said: Said | undefined) => said && doc.moments?.find(moment => covers(moment, said))
export const breaksAt = (doc: Pick<EditDocument, 'breaks'>, said: Said | undefined) => !!said && !!doc.breaks?.some(entry => entry.media === said.media && near(entry.at, said.start))

export type ShownCue = CaptionCue & { card?: Moment }
/** What is drawn for the words of a track: its caption lines, and a card where a moment has one. */
export function shownCues(doc: EditDocument, track: string): ShownCue[] {
  const lines = trackCaptions(doc, track)
  if (!doc.moments?.length) return lines
  return [...lines.filter(cue => !momentOf(doc, cue.words && wordSource(cue.words[0]))), ...trackCards(doc, track)].sort((a, b) => a.start - b.start)
}
export function trackCards(doc: EditDocument, track: string): (ShownCue & { card: Moment; words: CaptionWord[] })[] {
  const cards: (ShownCue & { card: Moment; words: CaptionWord[] })[] = []
  if (!doc.moments?.length) return cards
  let open: (typeof cards)[number] | undefined, last = -1
  for (const word of trackWords(doc, track)) {
    const said = wordSource(word), card = momentOf(doc, said)
    // The card of the words before leaves when the next word is said.
    if (open && (open.card !== card || said!.start < last)) { open.end = Math.min(open.end + HOLD, Math.max(open.end, word.start)); open = undefined }
    last = said?.start ?? -1
    if (!card) continue
    if (open) { open.words.push(word); open.end = word.end; open.text += ' ' + word.text.trim() } else cards.push(open = { start: word.start, end: word.end, text: word.text.trim(), words: [word], card })
  }
  if (open) open.end += HOLD
  return cards
}

/** What a card says: a verse keeps every word as it was said, and a word or number loses the comma after it. */
export const cardText = (card: Moment, words: string) =>
  card.as === 'scripture' ? (card.head ? card.head + '\n' : '') + words : (card.head ? card.head + '\n' : '') + (card.shown ?? words.replace(/[\s,.;:]+$/, ''))

/** A card as the text item that is drawn for it. It is never on the timeline itself. */
export function cardItem(doc: Pick<EditDocument, 'format' | 'cards'>, cue: ShownCue & { card: Moment }, track: string): TextItem {
  const look = doc.cards?.[cue.card.as] ?? CARDS[cue.card.as]
  const { tall: _tall, wide: _wide, ...spot } = look.place
  const place: Place = !cue.card.place ? look.place : { ...spot, hold: cue.card.place === 'middle' ? 'center' : cue.card.place, x: 0, y: cue.card.place === 'middle' ? 0 : 4, ...(look.place.tall?.size ? { tall: { size: look.place.tall.size } } : {}), ...(look.place.wide?.size ? { wide: { size: look.place.wide.size } } : {}) }
  return {
    id: 'card', kind: 'text', track, start: cue.start, length: cue.end - cue.start, text: cardText(cue.card, cue.text),
    props: { title: look.title, ...look.set, ...placeText(place, doc.format, look.title) }, by: { style: 'card', part: 'card', place },
  }
}

// ----------------------------------------------------------------- changing

/** The words of the edit said between two moments of the timeline. */
function wordsBetween(doc: EditDocument, from: number, to: number) {
  return doc.tracks.filter(track => !track.hidden).flatMap(track => trackWords(doc, track.id)).filter(word => (word.start + word.end) / 2 >= from - 1e-3 && (word.start + word.end) / 2 <= to + 1e-3)
}
const without = (doc: EditDocument, part: Said): Moment[] => (doc.moments ?? []).filter(moment => moment.media !== part.media || moment.end <= part.start + 1e-3 || moment.start >= part.end - 1e-3)
const freshMoment = (doc: EditDocument) => `w${Math.max(0, ...(doc.moments ?? []).map(moment => +moment.id.slice(1))) + 1}`
const withMoments = (doc: EditDocument, moments: Moment[]): EditDocument => {
  const { moments: _old, ...rest } = doc
  return { ...rest, ...(moments.length ? { moments: moments.sort((a, b) => a.media.localeCompare(b.media) || a.start - b.start) } : {}), updatedAt: Date.now() }
}

export type CardWish = { as: CardKind | 'normal'; head?: string; shown?: string; place?: Moment['place'] }
/** Shows a stretch of a file as a card, or as a normal caption again. Cards it overlaps make way. */
export function showSaid(doc: EditDocument, said: Said, wish: CardWish): EditDocument {
  const rest = without(doc, said)
  if (wish.as === 'normal') return rest.length === (doc.moments?.length ?? 0) ? doc : withMoments(doc, rest)
  if (rest.length >= MAX_MOMENTS) throw Error(`An edit can have ${MAX_MOMENTS} cards.`)
  const head = line(wish.head, MAX_HEAD), shown = line(wish.shown, MAX_SHOWN)
  if (shown && wish.as === 'scripture') throw Error('A Scripture card shows the words that were said. Correct the caption if one was misheard.')
  return withMoments(doc, [...rest, { id: freshMoment(doc), media: said.media, start: said.start, end: said.end, as: wish.as, ...(head ? { head } : {}), ...(shown ? { shown } : {}), ...(wish.place ? { place: wish.place } : {}) }])
}
/** The same for what is said between two moments of the timeline. */
export function showWordsAs(doc: EditDocument, from: number, to: number, wish: CardWish): EditDocument {
  const words = wordsBetween(doc, from, to)
  if (!words.length) throw Error('Nobody speaks there, or the words are not known yet.')
  const said = words.map(word => wordSource(word)!)
  if (said.some(entry => entry.media !== said[0].media)) throw Error('Those words come from more than one recording. Mark each part on its own.')
  const part = { media: said[0].media, start: Math.min(...said.map(entry => entry.start)), end: Math.max(...said.map(entry => entry.end)) }
  // Parts of a recording may have been put in another order, and then the stretch holds words nobody chose.
  const chosen = new Set(said.map(entry => entry.start))
  if (doc.tracks.flatMap(track => trackWords(doc, track.id)).some(word => { const at = wordSource(word)!; return at.media === part.media && at.start >= part.start && at.end <= part.end && !chosen.has(at.start) })) throw Error('Those words were moved apart in the recording. Mark each part on its own.')
  return showSaid(doc, part, wish)
}
/** Changes one card: its label, how it is written or its place. */
export function changeMoment(doc: EditDocument, id: string, patch: Partial<Pick<Moment, 'head' | 'shown' | 'place'>>): EditDocument {
  const moment = doc.moments?.find(entry => entry.id === id)
  if (!moment) return doc
  const next = { ...moment, ...patch }
  for (const key of ['head', 'shown', 'place'] as const) if (!next[key]) delete next[key]
  if (next.head) next.head = line(next.head, MAX_HEAD)
  if (next.shown) next.shown = line(next.shown, MAX_SHOWN)
  return withMoments(doc, doc.moments!.map(entry => entry === moment ? next : entry))
}

/** Sets where lines break inside a stretch of a file, in place of the breaks that were there. */
export function breakSaid(doc: EditDocument, said: Said, at: readonly number[]): EditDocument {
  const rest = (doc.breaks ?? []).filter(entry => entry.media !== said.media || entry.at < said.start - 0.005 || entry.at > said.end)
  const next = [...rest, ...at.map(second => ({ media: said.media, at: second }))]
  if (next.length > MAX_BREAKS) throw Error(`An edit can have ${MAX_BREAKS} line breaks.`)
  if (JSON.stringify(next) === JSON.stringify(doc.breaks ?? [])) return doc
  const { breaks: _old, ...kept } = doc
  return { ...kept, ...(next.length ? { breaks: next } : {}), updatedAt: Date.now() }
}
/** Begins a new caption line at the word said at each of these moments of the timeline, or joins it to the line before. */
export function breakLines(doc: EditDocument, times: readonly number[], join = false): EditDocument {
  const words = doc.tracks.filter(track => !track.hidden).flatMap(track => trackWords(doc, track.id))
  const said = times.map(time => {
    const word = words.find(entry => time >= entry.start - 0.02 && time < entry.end - 0.001) ?? words.filter(entry => entry.start >= time).sort((a, b) => a.start - b.start)[0]
    if (!word) throw Error(`Nothing is said at ${time.toFixed(2)}s.`)
    return wordSource(word)!
  })
  const gone = (entry: Break) => said.some(at => at.media === entry.media && near(at.start, entry.at))
  const next = [...(doc.breaks ?? []).filter(entry => !gone(entry)), ...(join ? [] : said.map(at => ({ media: at.media, at: at.start })))]
  if (join && next.length === (doc.breaks?.length ?? 0)) throw Error('No line was broken there by hand. A line also ends by itself after six words.')
  if (next.length > MAX_BREAKS) throw Error(`An edit can have ${MAX_BREAKS} line breaks.`)
  const { breaks: _old, ...kept } = doc
  return { ...kept, ...(next.length ? { breaks: next } : {}), updatedAt: Date.now() }
}

/** Every verse that is shown, for the person to check against their Bible. */
export const scriptureToCheck = (doc: EditDocument) => doc.tracks.filter(track => !track.hidden && !track.captionsHidden).flatMap(track => trackCards(doc, track.id)).filter(cue => cue.card.as === 'scripture')
  .map(cue => ({ at: cue.start, reference: cue.card.head ?? '', text: cue.text }))

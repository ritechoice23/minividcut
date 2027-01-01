// The editor's action for how a kind of card looks and behaves in this edit. A style can carry the
// same settings, and save-style keeps them. It is part of the one list in edit-actions.ts.

import type { ActionContext, ActionDef, Args, Param } from '../edit-actions.ts'
import { titles } from '../edit-properties.ts'
import { CARD_ARRIVALS, CARD_LETTERS, CARD_NUMBERS, CARD_SAID } from './card-play.ts'
import { cardKinds, CARDS, lookOf, readCards, type CardLook } from './moments.ts'
import { HOLDS } from './place.ts'

type Reading = { choose: (name: string, hint: string, choices: readonly string[], optional?: boolean) => Param; has: (args: Args, name: string) => boolean; str: (args: Args, name: string) => string }
const fail = (message: string): never => { throw Error(message) }
const PLACE = ['x', 'y', 'size'] as const, SET = ['font', 'weight', 'color', 'boxColor', 'boxOpacity', 'outline', 'outlineColor', 'tracking'] as const
const PLAY = { said: CARD_SAID, arrive: CARD_ARRIVALS, letters: CARD_LETTERS } as const
const COLORS = ['shadeColor', 'labelColor'] as const
/** Everything the text form takes, in words, made from the same lists that read it. */
const HELP = `“name value” pairs, comma between: hold (${HOLDS.join('|')}), x and y (distance from that edge, percent), size (1-100), ${SET.join(', ')}, ${Object.entries(CARD_NUMBERS).map(([key, [least, most]]) => `${key} ${least}-${most}`).join(', ')}, ${Object.entries(PLAY).map(([key, list]) => `${key} (${list.join('|')})`).join(', ')}, labelBelow true. Colors #rrggbb`

/** The look of a card after some settings in the text form. */
export function cardFrom(old: CardLook, text: string): CardLook {
  const next = { ...old, place: { ...old.place } as Record<string, unknown>, set: { ...old.set } as Record<string, unknown>, play: { ...old.play } as Record<string, unknown> }
  for (const part of text.split(/[,;\n]/).map(entry => entry.trim()).filter(Boolean)) {
    const [, name, said] = /^([A-Za-z]+)\s*[:=]?\s+(.+)$/.exec(part) ?? fail(`“${part}” is not a name and a value.`)
    const same = (list: readonly string[]) => list.find(entry => entry.toLowerCase() === said.toLowerCase()) ?? fail(`${name} is one of: ${list.join(', ')}.`)
    const number = (least = -Infinity, most = Infinity) => { const value = Number(said.replace('%', '')); return said && value >= least && value <= most ? value : fail(`${name} goes from ${least} to ${most}.`) }
    if (name === 'hold') next.place.hold = same(HOLDS)
    // One place for both shapes: what a shape had of its own gives way.
    else if ((PLACE as readonly string[]).includes(name)) { next.place[name] = name === 'size' ? number(1, 100) : number(-100, 100); for (const shape of ['tall', 'wide']) if (next.place[shape]) { const { [name]: _own, ...rest } = next.place[shape] as Record<string, unknown>; next.place[shape] = rest } }
    else if (name in PLAY) next.play[name] = same(PLAY[name as keyof typeof PLAY])
    else if (name in CARD_NUMBERS) { const [least, most] = CARD_NUMBERS[name as keyof typeof CARD_NUMBERS]; next.play[name] = number(least, most) }
    else if ((COLORS as readonly string[]).includes(name)) next.play[name] = said
    else if (name === 'labelBelow') next.play.labelBelow = said === 'true'
    else if ((SET as readonly string[]).includes(name)) next.set[name] = ['boxOpacity', 'outline', 'tracking'].includes(name) ? number() : said
    else fail(`${name} is not a setting of a card.`)
  }
  let wrong = false
  const read = readCards({ card: next }, () => { wrong = true })?.card
  return read && !wrong ? read : fail('One of these values cannot be used. Colors are written #rrggbb.')
}

export const cardAction = ({ choose, has, str }: Reading): ActionDef => ({
  id: 'set-card-look', label: 'Change how a card looks', group: 'Text', keywords: 'card design scripture verse big word number label place animation',
  description: 'How one kind of card looks everywhere in this edit. Only what you give changes. save-style keeps it for other edits.',
  params: [{ name: 'kind', type: 'text', hint: 'word, number, scripture, title, reference or a kind of the style' }, choose('design', 'Text style to start from', titles, true),
    { name: 'settings', type: 'text', hint: HELP, optional: true }, { name: 'reset', type: 'flag', hint: 'true goes back to the normal look first', optional: true }],
  run: (ctx: ActionContext, args) => {
    const kind = str(args, 'kind'), cards = ctx.doc.cards
    if (!cardKinds(cards).includes(kind)) return fail(`The cards of this edit are: ${cardKinds(cards).join(', ')}.`)
    const reset = String(args.reset) === 'true'
    if (!reset && !has(args, 'design') && !has(args, 'settings')) fail('Say what to change.')
    const start = reset && CARDS[kind] ? CARDS[kind] : lookOf(kind, cards)
    const design = has(args, 'design') ? titles.find(name => name === str(args, 'design')) ?? fail(`The text styles are: ${titles.join(', ')}.`) : start.title
    const old = cards?.[kind], look = { ...cardFrom({ ...start, title: design }, has(args, 'settings') ? str(args, 'settings') : ''), ...(old?.name ? { name: old.name } : {}), ...(old?.like ? { like: old.like } : {}) }
    return { ...ctx.doc, cards: { ...cards, [kind]: look }, updatedAt: Date.now() }
  },
})

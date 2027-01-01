// How a card behaves, apart from its design: what happens to the word being said, how it arrives,
// how much of a long text shows at once and what darkens the picture behind it. Everything is
// optional, and what is not set is drawn as the design has it. A new setting is one line here.

export const CARD_SAID = ['None', 'Color', 'Snug box'] as const
export const CARD_ARRIVALS = ['Pop', 'Fade', 'Reveal', 'None'] as const
export const CARD_LETTERS = ['As written', 'Uppercase'] as const

/** Least, most and what it is when nothing was set. */
export const CARD_NUMBERS = {
  /** How strong the words are that were not said yet. */
  rest: [0, 100, 100],
  /** From one row to the next, in percent of the letters. */
  leading: [80, 200, 120],
  /** The most words shown at once; a longer text is turned like a page. 0 shows all of it. */
  page: [0, 40, 0],
  /** How much the lower or upper part of the picture is darkened behind it. */
  shade: [0, 100, 0],
  /** Letters of the label against those of the card, and how round its corners are. */
  labelSize: [20, 150, 0],
  labelRound: [0, 100, 28],
  /** The soft dark edge behind letters without a box. */
  shadow: [0, 100, 69],
  /** The widest it may be, in percent of the frame. */
  wide: [20, 100, 0],
} as const
export type CardNumber = keyof typeof CARD_NUMBERS
export type CardPlay = Partial<Record<CardNumber, number>> & {
  said?: (typeof CARD_SAID)[number]
  arrive?: (typeof CARD_ARRIVALS)[number]
  letters?: (typeof CARD_LETTERS)[number]
  shadeColor?: string
  labelColor?: string
  /** The label stands under the words, not above them. */
  labelBelow?: boolean
}
const lists = { said: CARD_SAID, arrive: CARD_ARRIVALS, letters: CARD_LETTERS } as const

/** What can be used of some saved settings. `left` is called for anything that was dropped. */
export function readPlay(raw: unknown, left: () => void = () => {}): CardPlay | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const play: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    const range = Object.hasOwn(CARD_NUMBERS, key) ? CARD_NUMBERS[key as CardNumber] : undefined
    const fine = range ? typeof value === 'number' && value >= range[0] && value <= range[1]
      : Object.hasOwn(lists, key) ? (lists[key as keyof typeof lists] as readonly unknown[]).includes(value)
      : key === 'shadeColor' || key === 'labelColor' ? typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
      : key === 'labelBelow' && typeof value === 'boolean'
    if (fine) play[key] = value; else left()
  }
  return Object.keys(play).length ? play : undefined
}

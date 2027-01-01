// The lettering a title starts from. What the person sets on the title itself (font, colour, weight,
// spacing, box) always wins over what its style brings.

export type TitleFamily = 'Cards' | 'Clean' | 'Elegant' | 'Boxed' | 'Loud' | 'Playful'
export type TitleLook = {
  name: string
  family: TitleFamily
  font?: string
  /** A CSS font weight. */
  weight?: number
  italic?: boolean
  capitals?: boolean
  color?: string
  /** Letters coloured from top to bottom in place of one colour. */
  blend?: readonly [string, string]
  /** Space between letters, in hundredths of the size. */
  spacing?: number
  /** A shape behind each line. Corner is a share of the size; `edge` colours a bar at its left. */
  box?: { color: string; corner?: number; edge?: string }
  outline?: { color: string; width: number; hollow?: boolean }
  /** A hard shadow set off to the lower right, or a glow around the letters. */
  drop?: string
  glow?: string
  /** A line under the last line of text. */
  rule?: string
  /** How far down the frame it sits, in parts of the height. */
  lower?: number
  typed?: boolean
  slide?: boolean
  /** Drawn as a block whose lines break to fit, with the first line of the text apart from the rest. */
  card?: Card
}
export type Card = {
  /** The height of its letters, in percent of the shorter side of the video. */
  size: number
  /** Colours the label, the line and the spoken word. */
  accent: string
  /** The first line. `size` is a share of the letter size; with `label` it stands on a coloured plate. */
  head?: { size: number; color: string; label?: boolean; accent?: boolean; weight?: number; font?: string; capitals?: boolean }
  /** The size of the other lines, as a share. */
  body?: number
  /** A text of one line is the first line and not the body. */
  lead?: boolean
  panel?: { color: string; opacity: number; corner: number; edge?: boolean }
  /** A short line under the first line. */
  bar?: boolean
  align?: 'Left'
  /** How much of a wide video it may take across, and whether it stands at the side there. */
  wide?: number
  side?: boolean
  /** How far under the middle it rests until it is moved, in percent of the height. */
  y?: number
  icons?: boolean
  /** What its tile says. */
  sample: string
}

const dark = { color: '#10130f', opacity: 88, corner: 0.35 }
const label = { size: 0.6, color: '#161715', label: true, weight: 700, font: 'Segoe UI' }
export const TITLE_LOOKS: readonly TitleLook[] = [
  { name: 'Bold', family: 'Clean' },
  { name: 'Journal', family: 'Elegant', font: 'Georgia', italic: true },
  { name: 'Editorial', family: 'Elegant', font: 'Georgia', weight: 400 },
  { name: 'Highlight', family: 'Boxed', color: '#161715', box: { color: '#cefa72' } },
  { name: 'Typewriter', family: 'Playful', font: 'Consolas', typed: true },
  { name: 'Motion', family: 'Clean', slide: true },
  { name: 'Lower third', family: 'Clean', lower: 0.3 },
  { name: 'Callout', family: 'Boxed', box: { color: '#161715' } },
  { name: 'Light and wide', family: 'Clean', font: 'Segoe UI', weight: 300, capitals: true, spacing: 22 },
  { name: 'Underlined', family: 'Clean', font: 'Segoe UI', weight: 700, rule: '#cefa72' },
  { name: 'Film title', family: 'Elegant', font: 'Palatino Linotype', weight: 400, capitals: true, spacing: 30, color: '#f3e6c4' },
  { name: 'Invitation', family: 'Elegant', font: 'Segoe Script', weight: 400, color: '#ffe9d6' },
  { name: 'Golden', family: 'Elegant', font: 'Constantia', weight: 700, blend: ['#fff1b8', '#c98a1b'] },
  { name: 'Name tag', family: 'Boxed', font: 'Segoe UI', weight: 700, box: { color: '#14161c', edge: '#ff9f43' }, lower: 0.3 },
  { name: 'Pill', family: 'Boxed', font: 'Segoe UI', weight: 700, color: '#14161c', box: { color: '#ffffff', corner: 0.6 } },
  { name: 'Breaking', family: 'Boxed', font: 'Franklin Gothic Medium', weight: 700, capitals: true, box: { color: '#c81e2b' }, lower: 0.3 },
  { name: 'Sticky note', family: 'Boxed', font: 'Segoe Print', weight: 700, color: '#3b3413', box: { color: '#ffe36e', corner: 0.06 } },
  { name: 'Poster', family: 'Loud', font: 'Impact', weight: 400, capitals: true, spacing: 2 },
  { name: 'Hard shadow', family: 'Loud', font: 'Arial', capitals: true, color: '#ffd84d', drop: '#161715' },
  { name: 'Hollow', family: 'Loud', font: 'Arial', capitals: true, spacing: 4, outline: { color: '#ffffff', width: 4, hollow: true } },
  { name: 'Neon sign', family: 'Loud', font: 'Trebuchet MS', weight: 700, color: '#ffe3fb', glow: '#ff3fd0' },
  { name: 'Sunset', family: 'Loud', font: 'Arial', capitals: true, blend: ['#ffcf5c', '#ff4d7e'] },
  { name: 'Cut-out', family: 'Playful', font: 'Arial', color: '#ff5a5f', outline: { color: '#ffffff', width: 14 } },
  { name: 'Cartoon', family: 'Playful', font: 'Comic Sans MS', weight: 700, color: '#ffd84d', outline: { color: '#161715', width: 9 } },
  { name: 'Marker pen', family: 'Playful', font: 'Ink Free', weight: 700 },
  { name: 'Terminal', family: 'Playful', font: 'Consolas', weight: 700, color: '#7dff9b', box: { color: '#08110b' }, typed: true },
  { name: 'Scripture', family: 'Cards', font: 'Georgia', weight: 700, card: { size: 7, accent: '#cefa72', head: label, panel: dark, align: 'Left', wide: 0.72, y: 22, sample: 'The reference\nThe words of the verse' } },
  { name: 'Scripture at the side', family: 'Cards', font: 'Georgia', weight: 700, card: { size: 6.5, accent: '#cefa72', head: label, panel: dark, align: 'Left', wide: 0.44, side: true, sample: 'The reference\nThe words of the verse' } },
  { name: 'Big word', family: 'Cards', font: 'Arial', weight: 900, capitals: true, card: { size: 16, accent: '#cefa72', bar: true, sample: 'Amazing' } },
  { name: 'Big number', family: 'Cards', font: 'Arial', weight: 900, color: '#cefa72', card: { size: 28, accent: '#ffffff', sample: '365' } },
  { name: 'Opening title', family: 'Cards', font: 'Arial', weight: 900, card: { size: 12, accent: '#cefa72', lead: true, bar: true, head: { size: 1, color: '#ffffff' }, body: 0.48, wide: 0.86, sample: 'The title\nAnd a line under it' } },
  { name: 'Speaker', family: 'Cards', font: 'Segoe UI', weight: 400, card: { size: 5.6, accent: '#cefa72', lead: true, head: { size: 1, color: '#ffffff', weight: 800 }, body: 0.66, panel: { ...dark, corner: 0, edge: true }, align: 'Left', wide: 0.6, y: 28, sample: 'Their name\nWhat they do' } },
  { name: 'Social handles', family: 'Cards', font: 'Segoe UI', weight: 700, card: { size: 5.6, accent: '#cefa72', panel: { ...dark, corner: 0.6 }, icons: true, wide: 0.6, y: 28, sample: '@yourname' } },
]

const byName = new Map(TITLE_LOOKS.map(look => [look.name, look]))
export const titleLook = (name?: string): TitleLook => byName.get(name ?? '') ?? TITLE_LOOKS[0]
/** How far below the middle a title style sits, in hundredths of the height. */
export const titleDrop = (name?: string) => (name ? titleLook(name).lower ?? 0 : 0) * 100

/** The letter size of a text in the shape it is in. A card has a size of its own until one is set. */
export const titleSize = (p: { size?: number; title?: string; sticker?: string } | undefined, format: 'portrait' | 'landscape') => {
  const card = p?.sticker ? undefined : titleLook(p?.title).card
  return p?.size ?? (card ? card.size / 100 * 1080 / (format === 'portrait' ? 1920 : 1080) * 480 : 56)
}

/** The letters a title style brings, named as the settings name them: what a title shows until it is set. */
export function titleLetters(name?: string) {
  const { font = 'Arial', weight = 900, italic = false } = titleLook(name)
  return { font: font as string, italic: !!italic, weight: +weight < 350 ? 'Light' : +weight < 550 ? 'Regular' : +weight < 800 ? 'Bold' : 'Black' }
}

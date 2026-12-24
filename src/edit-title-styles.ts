// The lettering a title starts from. What the person sets on the title itself (font, colour, weight,
// spacing, box) always wins over what its style brings.

export type TitleFamily = 'Clean' | 'Elegant' | 'Boxed' | 'Loud' | 'Playful'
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
}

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
]

const byName = new Map(TITLE_LOOKS.map(look => [look.name, look]))
export const titleLook = (name?: string): TitleLook => byName.get(name ?? '') ?? TITLE_LOOKS[0]
/** How far below the middle a title style sits, in hundredths of the height. */
export const titleDrop = (name?: string) => (name ? titleLook(name).lower ?? 0 : 0) * 100

/** The letters a title style brings, named as the settings name them: what a title shows until it is set. */
export function titleLetters(name?: string) {
  const { font = 'Arial', weight = 900, italic = false } = titleLook(name)
  return { font: font as string, italic: !!italic, weight: +weight < 350 ? 'Light' : +weight < 550 ? 'Regular' : +weight < 800 ? 'Bold' : 'Black' }
}

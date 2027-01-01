// How captions look: a set of ready styles, and the settings a person (or the assistant) puts on top
// of one. The preview, the export and every sample read the same answer from `captionLook`.

import type { Props } from './edit-properties.ts'

export const CAPTION_CASES = ['As written', 'Uppercase', 'Lowercase', 'Title case'] as const
/** What happens to the word being said. */
export const CAPTION_EMPHASIS = ['None', 'Colour', 'Box', 'Snug box', 'Underline', 'Grow', 'Fill'] as const
export const CAPTION_MOTIONS = ['None', 'Fade', 'Pop', 'Rise', 'Slide', 'Typing', 'Reveal'] as const
export const CAPTION_BOXES = ['Block', 'Lines'] as const

export const CAPTION_ALIGNS = ['Left', 'Center', 'Right'] as const
/** One line that shrinks to fit, or letters of one size that break into even rows. */
export const CAPTION_FITS = ['One line', 'Same size'] as const
/** A new caption after so many words, or where the speaker pauses or ends a sentence. */
export const CAPTION_SPLITS = ['Count', 'Phrases'] as const
/** Which way a caption of several rows goes from its height on the picture. */
export const CAPTION_GROWS = ['Auto', 'Up', 'Middle', 'Down'] as const

export type CaptionLook = {
  font: string; weight: string; italic: boolean; letters: (typeof CAPTION_CASES)[number]
  color: string; accent: string; emphasis: (typeof CAPTION_EMPHASIS)[number]
  /** Thickness of the edge around the letters, as on titles. */
  outline: number; outlineColor: string
  /** 0 to 100, and the colour of the soft edge behind the letters: dark for a shadow, bright for a glow. */
  shadow: number; shadowColor: string
  /** How solid the box behind the words is, 0 for none. */
  box: number; boxColor: string; boxShape: (typeof CAPTION_BOXES)[number]; round: number
  /** Percent of the normal size. */
  size: number
  /** How far down the picture the words sit, in percent. */
  y: number
  /** The most words shown at once; 0 shows the whole line. */
  words: number
  align: (typeof CAPTION_ALIGNS)[number]
  /** What is kept free at both sides, in percent of the width. */
  margin: number
  fit: (typeof CAPTION_FITS)[number]; split: (typeof CAPTION_SPLITS)[number]; grow: (typeof CAPTION_GROWS)[number]
  /** From one row to the next, in percent of the letters. */
  leading: number
  /** How strong the words are that were not said yet. */
  rest: number
  spacing: number; motion: (typeof CAPTION_MOTIONS)[number]
}

const plain: CaptionLook = {
  font: 'Arial', weight: 'Bold', italic: false, letters: 'As written', color: '#ffffff', accent: '#cefa72', emphasis: 'None',
  outline: 0, outlineColor: '#000000', shadow: 70, shadowColor: '#000000', box: 0, boxColor: '#111111', boxShape: 'Block', round: 0,
  size: 100, y: 84, words: 0, spacing: 0, motion: 'None',
  align: 'Center', margin: 4, fit: 'One line', split: 'Count', grow: 'Auto', leading: 125, rest: 100,
}

type Style = { hint: string; look: Partial<CaptionLook> }
const styles: Record<string, Style> = {
  Highlight: { hint: 'White words, the spoken one in lime', look: { emphasis: 'Colour' } },
  'Soft box': { hint: 'White words on a dark box', look: { box: 80 } },
  Serif: { hint: 'A bookish typeface', look: { font: 'Georgia' } },
  'Bold yellow': { hint: 'Yellow and easy to read', look: { color: '#ffda55' } },
  Minimal: { hint: 'Small, light and quiet', look: { weight: 'Regular', size: 79, shadow: 30 } },
  'Word by word': { hint: 'One word at a time', look: { words: 1 } },
  'Big caps': { hint: 'Heavy capitals, three words at a time', look: { font: 'Impact', weight: 'Regular', letters: 'Uppercase', size: 150, outline: 7, shadow: 40, words: 3, emphasis: 'Colour', accent: '#ffe04a', motion: 'Pop', y: 76 } },
  'Sing along': { hint: 'Words fill with color as they are said', look: { emphasis: 'Fill', accent: '#5ff2ff', outline: 5, shadow: 40, size: 110 } },
  Marker: { hint: 'A bright box moves with the voice', look: { emphasis: 'Box', accent: '#7b3dff', outline: 4, shadow: 30, size: 115, words: 5 } },
  Bounce: { hint: 'The spoken word grows', look: { emphasis: 'Grow', accent: '#ff8a5f', weight: 'Black', outline: 6, size: 115, words: 4 } },
  'One big word': { hint: 'A single large word, popping in', look: { font: 'Impact', weight: 'Regular', letters: 'Uppercase', words: 1, size: 200, outline: 6, motion: 'Pop', y: 70 } },
  Underlined: { hint: 'A line runs under the spoken word', look: { emphasis: 'Underline', accent: '#ff5f8a', weight: 'Bold' } },
  Neon: { hint: 'Glowing letters for dark footage', look: { color: '#f6e9ff', shadowColor: '#ff3df2', shadow: 100, emphasis: 'Colour', accent: '#5ff2ff', weight: 'Bold' } },
  'Paper label': { hint: 'Dark words on white strips', look: { color: '#17150f', box: 100, boxColor: '#ffffff', boxShape: 'Lines', round: 12, shadow: 0 } },
  'Lime label': { hint: 'Dark capitals on lime strips', look: { color: '#1b2410', box: 100, boxColor: '#cefa72', boxShape: 'Lines', round: 24, shadow: 0, letters: 'Uppercase', weight: 'Black', size: 90 } },
  'News bar': { hint: 'A solid bar low on the picture', look: { font: 'Verdana', box: 100, boxColor: '#a3182b', shadow: 0, y: 91, size: 85 } },
  Cinema: { hint: 'Slim italics at the bottom edge', look: { font: 'Georgia', weight: 'Regular', italic: true, size: 82, y: 92, shadow: 45, color: '#fbf6e6' } },
  Headline: { hint: 'Large words at the top', look: { y: 13, size: 125, weight: 'Black', outline: 5, shadow: 40 } },
  'Centre stage': { hint: 'Short phrases in the middle', look: { y: 50, size: 150, weight: 'Black', words: 4, motion: 'Rise', outline: 4 } },
  Comic: { hint: 'Playful letters with a thick edge', look: { font: 'Comic Sans MS', color: '#ffe45f', outline: 9, outlineColor: '#1b1440', shadow: 0, size: 110, motion: 'Pop', words: 5 } },
  Typewriter: { hint: 'Letters are typed as the line starts', look: { font: 'Courier New', motion: 'Typing', box: 70, boxColor: '#0f1210', color: '#d6ffd8', shadow: 0, size: 88 } },
  Handwritten: { hint: 'Like a note on the picture', look: { font: 'Segoe Print', weight: 'Regular', shadow: 60, size: 105, motion: 'Fade' } },
  'Soft pastel': { hint: 'Rounded and gentle', look: { font: 'Trebuchet MS', color: '#4a2b4f', box: 92, boxColor: '#ffdfec', round: 45, shadow: 0, motion: 'Fade', size: 92 } },
  'Thick outline': { hint: 'White with a heavy black edge', look: { weight: 'Black', outline: 12, shadow: 0, size: 112 } },
  'Quiet lowercase': { hint: 'Small, spaced, all lowercase', look: { font: 'Segoe UI', weight: 'Light', letters: 'Lowercase', spacing: 12, size: 80, shadow: 45 } },
  'Studio red': { hint: 'Large, set to the left, a red box on the spoken word', look: { weight: 'ExtraBold', spacing: -3, emphasis: 'Snug box', accent: '#ff2f45', shadow: 0, size: 88, y: 74, align: 'Left', margin: 7, fit: 'Same size', split: 'Phrases', grow: 'Middle', leading: 118, rest: 62, motion: 'Reveal' } },
  'Studio lime': { hint: 'Even centered rows, a lime box on the spoken word', look: { weight: 'ExtraBold', spacing: -2, emphasis: 'Snug box', accent: '#5b8c00', shadow: 35, size: 84, y: 76, margin: 8, fit: 'Same size', split: 'Phrases', grow: 'Middle', leading: 120, rest: 70, motion: 'Reveal' } },
  'Side to side': { hint: 'Phrases slide in', look: { motion: 'Slide', words: 5, weight: 'Black', color: '#ffffff', box: 88, boxColor: '#1d3bff', shadow: 0, round: 10 } },
}
export const captionStyles: string[] = Object.keys(styles)
export const captionHint = (style: string) => styles[style]?.hint ?? ''

/** What each setting on a clip changes about the look. */
const settings = {
  captionFont: 'font', captionWeight: 'weight', captionItalic: 'italic', captionCase: 'letters', captionColor: 'color', captionAccent: 'accent', captionEmphasis: 'emphasis',
  captionOutline: 'outline', captionOutlineColor: 'outlineColor', captionShadow: 'shadow', captionShadowColor: 'shadowColor', captionBox: 'box', captionBoxColor: 'boxColor',
  captionBoxShape: 'boxShape', captionRound: 'round', captionSize: 'size', captionY: 'y', captionWords: 'words', captionSpacing: 'spacing', captionMotion: 'motion',
  captionAlign: 'align', captionMargin: 'margin', captionFit: 'fit', captionSplit: 'split', captionGrow: 'grow', captionLeading: 'leading', captionRest: 'rest',
} as const satisfies Partial<Record<keyof Props, keyof CaptionLook>>
export type CaptionSetting = keyof typeof settings
export const CAPTION_SETTINGS = Object.keys(settings) as CaptionSetting[]

/** The full look of a clip's captions: its style, with whatever was set on top. */
export function captionLook(props: Props = {}): CaptionLook {
  const look = { ...plain, ...styles[props.caption ?? 'Highlight']?.look } as Record<string, unknown>
  for (const key of CAPTION_SETTINGS) {
    if (props[key] === undefined) continue
    // Size is against the style's own size, so 100 always means how the style was drawn.
    look[settings[key]] = key === 'captionSize' ? (look.size as number) * props.captionSize! / 100 : props[key]
  }
  return look as CaptionLook
}

/** Settings that belong to the video more than to a style, so they stay when another style is picked. */
const STAY: readonly CaptionSetting[] = ['captionCase', 'captionSize', 'captionY']

/** The settings of a clip after picking a caption style: the style's own look, keeping capitals, size and place. */
export function withCaptionStyle(props: Props | undefined, style: string, extra: Props = {}): Props {
  const next: Props = { ...props, caption: style }
  for (const key of CAPTION_SETTINGS) if (!STAY.includes(key)) delete next[key]
  return { ...next, ...extra }
}

/** Only the caption settings of an item, to compare or copy them. */
export const captionProps = (props: Props = {}): Props =>
  Object.fromEntries(Object.entries(props).filter(([key]) => key === 'caption' || (CAPTION_SETTINGS as string[]).includes(key)))

export function captionText(text: string, letters: CaptionLook['letters']) {
  if (letters === 'Uppercase') return text.toLocaleUpperCase()
  if (letters === 'Lowercase') return text.toLocaleLowerCase()
  if (letters === 'Title case') return text.toLocaleLowerCase().replace(/(^|[\s([“"'-])(\p{L})/gu, (_all, before: string, letter: string) => before + letter.toLocaleUpperCase())
  return text
}

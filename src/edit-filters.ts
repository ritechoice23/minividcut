// The named colour looks. Each is a chain of colour steps the renderer applies to a picture.
// Names are saved in edits, so a name is never changed or taken away.

const families = {
  Film: {
    'Faded film': 'contrast(.75) sepia(.2)',
    'Warm print': 'sepia(.24) saturate(1.22) contrast(1.06) brightness(1.03)',
    'Cool print': 'saturate(.86) contrast(1.1) hue-rotate(10deg) brightness(1.02)',
    'Old reel': 'sepia(.62) contrast(1.12) brightness(.95) saturate(.8)',
    'Matte grey': 'contrast(.82) brightness(1.08) saturate(.72)',
    'Late show': 'contrast(1.2) saturate(.82) brightness(.9) sepia(.12)',
    'Teal shadow': 'sepia(.18) hue-rotate(-14deg) saturate(1.28) contrast(1.14)',
    'Bleached': 'saturate(.42) contrast(1.36) brightness(1.05)',
    'Drive-in': 'sepia(.3) hue-rotate(-18deg) saturate(1.5) contrast(.94)',
  },
  Warm: {
    'Golden hour': 'sepia(.32) saturate(1.32) contrast(1.08)',
    Amber: 'sepia(.55) saturate(1.8)',
    Honey: 'sepia(.4) saturate(1.5) brightness(1.08)',
    Desert: 'sepia(.48) saturate(1.25) contrast(1.15) hue-rotate(-8deg)',
    Ember: 'sepia(.42) saturate(1.9) hue-rotate(-16deg) contrast(1.1) brightness(.94)',
    Peach: 'sepia(.22) saturate(1.2) hue-rotate(-10deg) brightness(1.12) contrast(.94)',
    Candlelight: 'sepia(.5) saturate(1.35) brightness(.86) contrast(1.08)',
    Harvest: 'sepia(.36) saturate(1.4) hue-rotate(6deg) contrast(1.05)',
  },
  Cool: {
    Nordic: 'saturate(.62) hue-rotate(18deg)',
    'Deep sea': 'hue-rotate(-25deg) brightness(.8)',
    Glacier: 'saturate(.75) hue-rotate(12deg) brightness(1.14) contrast(1.04)',
    Moonlit: 'saturate(.5) hue-rotate(22deg) brightness(.76) contrast(1.16)',
    'Rainy day': 'saturate(.58) contrast(.94) brightness(.93) hue-rotate(8deg)',
    Mint: 'hue-rotate(28deg) saturate(.92) brightness(1.08)',
    Steel: 'saturate(.35) contrast(1.22) hue-rotate(14deg)',
    'Pine forest': 'hue-rotate(16deg) saturate(1.1) contrast(1.12) brightness(.88)',
  },
  Bright: {
    Vivid: 'contrast(1.32) saturate(1.45)',
    Airy: 'brightness(1.25) saturate(.68)',
    Crisp: 'contrast(1.18) brightness(1.06) saturate(1.08)',
    'Clean white': 'brightness(1.18) contrast(1.06) saturate(.95)',
    Tropic: 'saturate(1.7) contrast(1.08) brightness(1.05) hue-rotate(-6deg)',
    'Candy shop': 'saturate(1.65) brightness(1.1) contrast(.96) hue-rotate(-12deg)',
    Spring: 'saturate(1.25) brightness(1.12) hue-rotate(8deg)',
    'Fresh food': 'saturate(1.38) contrast(1.1) brightness(1.07) sepia(.08)',
    'Soft skin': 'brightness(1.09) contrast(.92) saturate(1.05) sepia(.08)',
  },
  Moody: {
    Dusk: 'brightness(.82) saturate(1.18) hue-rotate(-14deg) contrast(1.1)',
    Storm: 'saturate(.48) contrast(1.32) brightness(.8)',
    'Night street': 'saturate(1.35) contrast(1.28) brightness(.8) hue-rotate(10deg)',
    'Low key': 'contrast(1.42) brightness(.76) saturate(.9)',
    Velvet: 'contrast(1.12) saturate(1.2) hue-rotate(-20deg) brightness(.86)',
    Rust: 'sepia(.45) saturate(1.3) contrast(1.24) brightness(.84)',
    'Quiet room': 'contrast(.88) saturate(.7) brightness(.92) sepia(.14)',
  },
  'Black and white': {
    Noir: 'grayscale(1) contrast(1.25)',
    'Soft mono': 'grayscale(1) contrast(.88) brightness(1.1)',
    'Hard mono': 'grayscale(1) contrast(1.75) brightness(.98)',
    'Silver mono': 'grayscale(1) brightness(1.18) contrast(1.08)',
    'Warm mono': 'grayscale(1) sepia(.38) contrast(1.08)',
    'Blue mono': 'grayscale(1) sepia(.5) hue-rotate(175deg) saturate(.9)',
    'Hint of colour': 'grayscale(.72) contrast(1.12)',
  },
  Bold: {
    'Neon night': 'saturate(2) contrast(1.24) hue-rotate(-24deg) brightness(.94)',
    'Pink wash': 'sepia(.5) hue-rotate(-62deg) saturate(1.7) brightness(1.04)',
    'Purple rain': 'sepia(.45) hue-rotate(-105deg) saturate(1.6) brightness(.95)',
    'Blue print': 'sepia(.7) hue-rotate(168deg) saturate(1.8) contrast(1.05)',
    'Green screen': 'sepia(.75) hue-rotate(62deg) saturate(1.7) contrast(1.15)',
    'Red alert': 'sepia(.8) hue-rotate(-48deg) saturate(2) contrast(1.1)',
    'Other world': 'hue-rotate(150deg) saturate(1.2)',
    Poster: 'contrast(1.9) saturate(1.7) brightness(1.02)',
  },
} as const

export type FilterFamily = keyof typeof families
export const FILTER_FAMILIES = Object.keys(families) as FilterFamily[]
export const filterFamily = (name: string): FilterFamily | undefined => FILTER_FAMILIES.find(family => Object.hasOwn(families[family], name))
export const filters: Record<string, string> = Object.assign({}, ...Object.values(families))

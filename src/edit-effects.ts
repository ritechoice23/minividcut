// Every effect a picture can carry, by family. What each one draws is in edit-effect-canvas.ts.
// Kinds are saved in edits, so a kind is never renamed or taken away.

const families = {
  Movement: [
    ['punch-in', 'Punch-in', 'Zooms in a little for emphasis'],
    ['slow-zoom', 'Slow zoom', 'Drifts closer over the clip'],
    ['zoom-back', 'Slow pull back', 'Starts close and drifts away'],
    ['pan-left', 'Drift left', 'Glides towards the left'],
    ['pan-right', 'Drift right', 'Glides towards the right'],
    ['tilt-up', 'Drift up', 'Glides upwards'],
    ['tilt-down', 'Drift down', 'Glides downwards'],
    ['handheld', 'Handheld', 'The small sway of a held camera'],
    ['shake', 'Shake', 'A hard rattle for impacts'],
    ['pulse', 'Pulse', 'Swells twice a second, like a beat'],
    ['sway', 'Sway', 'Rocks gently from side to side'],
    ['bounce-in', 'Bounce in', 'Springs into place at the start'],
    ['spin-in', 'Spin in', 'Turns into place at the start'],
  ],
  Light: [
    ['glow', 'Soft glow', 'Lightens the highlights'],
    ['dream', 'Dream haze', 'Bright parts bleed softly'],
    ['leak', 'Light leak', 'Warm light from the left edge'],
    ['rainbow', 'Prism leak', 'Coloured light moving across'],
    ['flare', 'Sun flare', 'A low sun in the corner'],
    ['rays', 'Light rays', 'Beams falling from above'],
    ['bokeh', 'Bokeh', 'Drifting out-of-focus lights'],
    ['spotlight', 'Spotlight', 'Only the middle stays lit'],
    ['flash', 'Camera flash', 'A white burst at the start'],
    ['flicker', 'Flicker', 'Light that is never quite steady'],
    ['vignette', 'Vignette', 'Darkens the edges'],
    ['dim', 'Dim', 'Darkens the picture so text reads better'],
  ],
  Texture: [
    ['grain', 'Film grain', 'Moving texture'],
    ['dust', 'Dust and scratches', 'Marks of an old reel'],
    ['film-burn', 'Film burn', 'Glowing edges, like a reel running out'],
    ['scan-lines', 'Scan lines', 'The lines of an old screen'],
    ['tape', 'Worn tape', 'Lines, noise and a rolling band'],
    ['print-dots', 'Print dots', 'The dots of a printed comic'],
  ],
  Atmosphere: [
    ['rain', 'Rain', 'Falling rain'],
    ['snow', 'Snow', 'Slow falling snow'],
    ['fog', 'Fog', 'Drifting mist'],
    ['sparkles', 'Sparkles', 'Twinkling points of light'],
    ['fireflies', 'Fireflies', 'Warm lights that wander'],
    ['embers', 'Embers', 'Sparks rising from below'],
    ['bubbles', 'Bubbles', 'Floating up'],
    ['confetti', 'Confetti', 'Paper falling, for a win'],
    ['petals', 'Petals', 'Blossom on the wind'],
    ['hearts', 'Hearts', 'Rising hearts'],
  ],
  Distort: [
    ['blur', 'Blur', 'Softens the whole picture'],
    ['tilt-shift', 'Miniature', 'Sharp in the middle, soft above and below'],
    ['zoom-blur', 'Rush', 'Streaks out from the middle'],
    ['pixelate', 'Pixelate', 'Large blocks, to hide or to style'],
    ['colour-split', 'Colour split', 'Red and blue slip apart'],
    ['glitch', 'Glitch', 'Slices jump sideways'],
    ['waves', 'Underwater', 'Ripples through the picture'],
    ['ghost', 'Double image', 'A faint second copy on top'],
    ['mirror', 'Mirror', 'The left half reflected'],
    ['mirror-down', 'Water mirror', 'The top half reflected below'],
    ['four-up', 'Four screens', 'The picture four times'],
    ['three-up', 'Three panels', 'The middle, three times'],
    ['sketch', 'Pencil sketch', 'Turns edges into drawn lines'],
    ['negative', 'Negative', 'Flips every colour'],
  ],
  Frame: [
    ['letterbox', 'Wide bars', 'Black bars above and below'],
    ['rounded', 'Rounded corners', 'Softens the corners'],
    ['white-frame', 'White frame', 'A thick white edge'],
    ['thin-frame', 'Fine line', 'A thin line inside the edge'],
    ['film-strip', 'Film strip', 'Sprocket holes down both sides'],
    ['viewfinder', 'Viewfinder', 'Camera corners and a red dot'],
    ['fade-in', 'Fade from black', 'Comes up from black'],
    ['fade-out', 'Fade to black', 'Goes down to black at the end'],
  ],
  Colour: [
    ['colour-pop', 'Colour pop', 'More contrast and colour'],
    ['black-white', 'Black & white', 'Removes the colour'],
  ],
} as const

export type EffectFamily = keyof typeof families
export type EffectKind = (typeof families)[EffectFamily][number][0]
export const EFFECTS: readonly { kind: EffectKind; label: string; hint: string; family: EffectFamily }[] =
  (Object.keys(families) as EffectFamily[]).flatMap(family => families[family].map(([kind, label, hint]) => ({ kind, label, hint, family })))

const joins = {
  Blend: [['crossfade', 'Crossfade'], ['blur', 'Blur'], ['dip-black', 'Dip to black'], ['dip-white', 'Dip to white'], ['flash', 'Flash']],
  Move: [['push', 'Push'], ['cover', 'Slide over'], ['drop', 'Drop in'], ['rise', 'Rise in'], ['quick-zoom', 'Quick zoom'], ['grow', 'Grow'], ['spin', 'Spin']],
  Wipe: [['swipe', 'Swipe'], ['diagonal', 'Diagonal wipe'], ['doors', 'Doors'], ['blinds', 'Blinds'], ['clock', 'Clock'], ['checker', 'Checkerboard']],
  Shape: [['iris', 'Iris'], ['diamond', 'Diamond'], ['star', 'Star'], ['heart', 'Heart']],
} as const
export type TransitionFamily = keyof typeof joins
export type TransitionKind = (typeof joins)[TransitionFamily][number][0]
export const TRANSITIONS: readonly { kind: TransitionKind; label: string; family: TransitionFamily }[] =
  (Object.keys(joins) as TransitionFamily[]).flatMap(family => joins[family].map(([kind, label]) => ({ kind, label, family })))

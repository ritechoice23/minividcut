// The numbers an item can be set to: least, most, and what it starts at.

export const ranges = {
  x: [-100, 100, 0],
  y: [-100, 100, 0],
  scale: [5, 400, 100],
  rotation: [-180, 180, 0],
  opacity: [0, 100, 100],
  /** How far out of focus the whole item is. */
  soften: [0, 100, 0],
  /** How long the shutter stays open while something moves, against a thirtieth of a second. */
  motionBlur: [0, 100, 0],
  warmth: [-100, 100, 0],
  contrast: [-100, 100, 0],
  saturation: [-100, 100, 0],
  brightness: [-100, 100, 0],
  intensity: [0, 100, 100],
  size: [8, 200, 56],
  gain: [-60, 12, 0],
  fadeIn: [0, 30, 0],
  fadeOut: [0, 30, 0],
  rate: [0.25, 4, 1],
  crop: [0, 45, 0],
  duckLevel: [-40, 0, -12],
  /** How much noise is taken out, in dB, when the sound is cleaned up. */
  noise: [3, 30, 10],
  /** Size of the captions against how they are normally drawn, in percent. */
  captionSize: [50, 200, 100],
  /** How far down the picture captions sit, in percent. */
  captionY: [5, 95, 84],
  /** The most caption words shown at once; 0 shows the whole line. */
  captionWords: [0, 12, 0],
  captionOutline: [0, 30, 0],
  captionShadow: [0, 100, 70],
  captionBox: [0, 100, 0],
  captionRound: [0, 50, 0],
  captionSpacing: [-10, 50, 0],
  tracking: [-10, 50, 0],
  outline: [0, 30, 0],
  boxOpacity: [0, 100, 0],
}
export type Numeric = keyof typeof ranges

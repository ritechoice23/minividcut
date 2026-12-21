/** On-screen guides that help place things: safe areas, the parts of a short-video app that cover the picture, thirds and the centre. */
export const GUIDES = ['off', 'safe', 'social', 'thirds', 'center'] as const
export type Guide = (typeof GUIDES)[number]

export const GUIDE_LABELS: Record<Guide, string> = {
  off: 'No guides',
  safe: 'Safe area',
  social: 'Short-video app zones',
  thirds: 'Rule of thirds',
  center: 'Centre lines',
}

/** Fractions of the frame the apps cover on a tall video: the top bar, the bottom caption and buttons, the side rail. */
export const SOCIAL_ZONES = { top: 0.1, bottom: 0.22, side: 0.14 }

export type Snap = { value: number; x: boolean; y: boolean }

/** Pulls a position (-100 to 100, 0 is the middle) onto the centre lines when it is within `reach` of them. */
export function snapToCentre(x: number, y: number, reach = 2): { x: number; y: number; onX: boolean; onY: boolean } {
  const onX = Math.abs(x) <= reach
  const onY = Math.abs(y) <= reach
  return { x: onX ? 0 : x, y: onY ? 0 : y, onX, onY }
}

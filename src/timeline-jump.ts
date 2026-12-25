// Where the timeline keys take the playhead, in Clips and in Edits. Times are timeline seconds.

export type Jump = 'go-start' | 'go-end' | 'frame-back' | 'frame-forward' | 'cut-back' | 'cut-forward' | 'marker-back' | 'marker-forward'

/** The keys, one list for both tabs. Clips also lets a person change them in Settings. */
export const JUMP_KEYS: Readonly<Record<string, Jump>> = {
  home: 'go-start', end: 'go-end',
  ',': 'frame-back', '.': 'frame-forward',
  arrowup: 'cut-back', arrowdown: 'cut-forward',
  pageup: 'marker-back', pagedown: 'marker-forward',
}

export const FRAME = 1 / 30

/** Closer than this counts as already there, so pressing a key again moves on instead of sticking. */
const NEAR = 0.005

/** The new playhead time, or null when there is nowhere to go, such as no marker that way. */
export function jumpTime(jump: Jump, now: number, end: number, cuts: readonly number[], markers: readonly number[]): number | null {
  const inside = (time: number) => Math.min(end, Math.max(0, time))
  const before = (times: readonly number[]) => times.reduce<number | null>((best, time) => time < now - NEAR && (best === null || time > best) ? time : best, null)
  const after = (times: readonly number[]) => times.reduce<number | null>((best, time) => time > now + NEAR && time <= end + NEAR && (best === null || time < best) ? time : best, null)
  switch (jump) {
    case 'go-start': return 0
    case 'go-end': return end
    case 'frame-back': return inside(now - FRAME)
    case 'frame-forward': return inside(now + FRAME)
    case 'cut-back': return before([0, ...cuts])
    case 'cut-forward': return after([...cuts, end])
    case 'marker-back': return before(markers)
    case 'marker-forward': return after(markers)
  }
}

/** Menus, lists, tabs and dialogs use these keys to move inside themselves, so the timeline leaves them alone there. */
export const ownsJumpKeys = (target: { closest(selector: string): unknown } | null) =>
  Boolean(target?.closest('input, select, textarea, [role="menu"], [role="listbox"], [role="tablist"], [role="dialog"], [role="slider"]'))

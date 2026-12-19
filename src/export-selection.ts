// Which rows of the export window are ticked, and what that means for the export.
//
// The window lists each clip, and exactly what is ticked is exported, so a clip
// is never replaced by the whole video. With no clips there is one row (id 0)
// for the whole thing: the edited video, or the current range.

/** Which clips are exported, and whether the whole thing is (only when there are no clips to choose from). */
export function exportChoice(input: { clipIds: readonly number[]; checked: ReadonlySet<number> }) {
  return {
    includeWhole: input.clipIds.length === 0 && input.checked.has(0),
    clipIds: input.clipIds.filter(id => input.checked.has(id)),
  }
}

/**
 * Whether the result of the last export still describes what the window would export now. Each clip
 * is identified by a fingerprint of its range, so trimming a clip or ticking another one makes the
 * old "Export complete" stale and it should not be shown as the state of the new selection.
 */
export function resultIsCurrent(exported: ReadonlyMap<number, string>, current: ReadonlyMap<number, string>, checked: ReadonlySet<number>): boolean {
  const ticked = [...checked].filter(id => current.has(id))
  if (ticked.length !== exported.size) return false
  return ticked.every(id => exported.has(id) && exported.get(id) === current.get(id))
}

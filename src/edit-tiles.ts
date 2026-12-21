// What a shelf tile does when it is clicked, so its label says so. Only Styles audition a look
// without changing the edit; every other tile changes the edit at once (and can be undone).

export type TileAction = { verb: string; title: string; commits: boolean }

/** Which clips a caption look goes to: the selected clip when one is selected, otherwise every clip. */
export function captionTargets(clipIds: readonly string[], selected?: string | null): string[] {
  return selected && clipIds.includes(selected) ? [selected] : [...clipIds]
}

export function tileAction(tab: string, label: string, selectedClip = false): TileAction {
  if (tab === 'Styles') return { verb: 'Preview', title: 'Preview ' + label + ' without changing the edit', commits: false }
  if (tab === 'Captions' && label === 'SRT') return { verb: 'Export', title: 'Export the captions as an SRT file', commits: false }
  if (tab === 'Captions') return { verb: 'Apply', title: 'Apply ' + label + (selectedClip ? ' to the selected clip' : ' to every clip in this edit'), commits: true }
  if (tab === 'Effects') return { verb: 'Apply', title: 'Turn ' + label + ' on or off for the selected picture', commits: true }
  if (tab === 'Transitions') return { verb: 'Apply', title: 'Use ' + label + ' where the selected shot comes in', commits: true }
  if (tab === 'Text') return { verb: 'Add', title: 'Add ' + label + ' at the playhead, or restyle the selected title', commits: true }
  if (tab === 'Shapes') return { verb: 'Add', title: 'Draw a ' + label.toLowerCase() + ' at the playhead', commits: true }
  if (tab === 'Layers') return { verb: 'Add', title: 'Add a ' + label.toLowerCase() + ' layer over everything beneath it, from the playhead', commits: true }
  if (tab === 'Stickers' || tab === 'Audio') return { verb: 'Add', title: 'Add ' + label + ' to the timeline', commits: true }
  return { verb: 'Apply', title: 'Apply ' + label + ' to the selected picture', commits: true }
}

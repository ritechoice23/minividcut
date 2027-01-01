// What the Edits Export button says while a render runs. The percentage counts frames
// handed to the encoder; the encoder still has to close the file, so the last stretch is
// its own state instead of a stuck "100%".

export type ExportStage =
  | { stage: 'outlining'; percent: number }
  | { stage: 'mastering' }
  | { stage: 'rendering'; percent: number }
  | { stage: 'finishing' }
  | { stage: 'canceling' }

/** Frames handed over so far as a percentage; it never reads 100 while the file is unfinished. */
export const renderingPercent = (done: number, total: number): ExportStage => ({
  stage: 'rendering',
  percent: total > 0 ? Math.max(0, Math.min(99, Math.floor((done * 100) / total))) : 0,
})

/** The button opens the export window, where an export is canceled, so it only says how things are going. */
export function exportButton(state: ExportStage | null, posting: number | null = null): { label: string; fill: number | null; busy: boolean } {
  if (!state) return posting === null ? { label: 'Export', fill: null, busy: false } : { label: `Posting ${posting}%`, fill: posting, busy: true }
  if (state.stage === 'canceling') return { label: 'Canceling…', fill: null, busy: true }
  if (state.stage === 'mastering') return { label: 'Finishing the sound…', fill: null, busy: true }
  if (state.stage === 'finishing') return { label: 'Finishing…', fill: null, busy: true }
  return { label: `${state.stage === 'outlining' ? 'Outlining' : 'Exporting'} ${state.percent}%`, fill: state.percent, busy: true }
}

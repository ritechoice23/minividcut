// What the Edits Export button says while a render runs. The percentage counts frames
// handed to the encoder; the encoder still has to close the file, so the last stretch is
// its own state instead of a stuck "100%".

export type ExportStage =
  | { stage: 'rendering'; percent: number }
  | { stage: 'finishing' }
  | { stage: 'canceling' }

/** Frames handed over so far as a percentage; it never reads 100 while the file is unfinished. */
export const renderingPercent = (done: number, total: number): ExportStage => ({
  stage: 'rendering',
  percent: total > 0 ? Math.max(0, Math.min(99, Math.floor((done * 100) / total))) : 0,
})

export function exportButton(state: ExportStage | null): { label: string; fill: number | null; busy: boolean; disabled: boolean } {
  if (!state) return { label: 'Export', fill: null, busy: false, disabled: false }
  if (state.stage === 'canceling') return { label: 'Canceling…', fill: null, busy: true, disabled: true }
  if (state.stage === 'finishing') return { label: 'Cancel · Finishing…', fill: null, busy: true, disabled: false }
  return { label: 'Cancel · ' + state.percent + '%', fill: state.percent, busy: false, disabled: false }
}

// The window in words, for an assistant that is asked about what the person sees. Names are the ones
// on the buttons, and the reasons are the ones the window itself goes by.

import { ACTIONS, unavailable } from '../edit-actions.ts'
import { findItem, type EditDocument } from '../edit-doc.ts'
import { itemBlock, libraryBlock, timelineBlock, type Showing } from '../edits/blocked.ts'
import { itemTabs, type InspectorTab } from '../edit-workspace.ts'
import type { Shelf } from '../EditShelf'

export type Screen = Showing & {
  doc: EditDocument
  time: number
  playing: boolean
  selection: readonly string[]
  /** The library open in the left panel; the AI chat when there is none. */
  library: Shelf | undefined
  inspector: InspectorTab | undefined
  pane: 'timeline' | 'transcript'
  zoom: number
  /** The message at the bottom of the window. */
  message: string
  exporting?: string
  /** Why Export is greyed out; empty when it is not. */
  cannotExport: string
  transcribing: Readonly<Record<string, number>>
  missing: readonly string[]
  canUndo: boolean
  canRedo: boolean
}

const sec = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)}s`

export function describeScreen(screen: Screen): string {
  const { doc, selection, time } = screen
  const item = selection[0] ? findItem(doc, selection[0]) : undefined
  const name = (id: string) => doc.media.find(media => media.id === id)?.name ?? id
  const listed = (what: string, names: readonly string[]) => names.length ? [`${what}: ${names.join(', ')}.`] : []
  const flagged = (key: 'locked' | 'hidden' | 'muted' | 'captionsHidden') => doc.tracks.flatMap((track, at) => track[key] ? [`track ${at + 1} “${track.name}”`] : [])
  const [library, timeline] = [libraryBlock(screen, screen.library), timelineBlock(screen)]
  const refused = ACTIONS.filter(action => action.needs).flatMap(action => {
    const why = unavailable(action, { doc, time, selection })
    return why ? [{ why, label: action.label }] : []
  })
  const reasons = [...new Set(refused.map(entry => entry.why))]
  return [
    `Left panel: ${screen.library ?? 'the AI chat'}.${library ? ` It does not react now: ${library}` : ''}`,
    item ? `Right panel: settings of ${item.id} (${item.kind}), tab ${screen.inspector && itemTabs(item).includes(screen.inspector) ? screen.inspector : itemTabs(item)[0]} of ${itemTabs(item).join(', ')}.${itemBlock(doc, item) ? ` It cannot be changed: ${itemBlock(doc, item)}` : ''}`
      : 'Right panel: settings of the whole edit, because nothing is selected.',
    `Bottom: ${screen.pane === 'transcript' ? 'the words' : 'the timeline'}, zoomed ${Math.round(screen.zoom * 10) / 10}×.${timeline ? ` It cannot be changed now: ${timeline}` : ''}`,
    `Selected: ${selection.length ? selection.join(', ') : 'nothing'}. Playhead at ${sec(time)}, ${screen.playing ? 'playing' : 'standing still'}.`,
    screen.arriving ? 'A preview by the AI is still arriving.' : screen.preview ? 'A preview by the AI is open, with Keep and Discard under the chat.' : 'No preview is open.',
    ...listed('Locked', flagged('locked')), ...listed('Hidden', flagged('hidden')), ...listed('Muted', flagged('muted')), ...listed('Captions left out of the video', flagged('captionsHidden')),
    ...(screen.locks ? [`${screen.locks} part${screen.locks === 1 ? ' is' : 's are'} locked against the AI, shown above the chat.`] : []),
    ...listed('Files that cannot be found', screen.missing.map(name)),
    ...listed('Being transcribed', Object.entries(screen.transcribing).map(([id, done]) => `${name(id)} ${Math.round(done * 100)}%`)),
    screen.exporting ? `An export is running: ${screen.exporting}.` : screen.cannotExport ? `Export is greyed out: ${screen.cannotExport}` : 'Export can be used.',
    `Undo is ${screen.canUndo ? 'possible' : 'not possible: nothing has been changed yet'}. Redo is ${screen.canRedo ? 'possible' : 'not possible: nothing was undone'}.`,
    screen.message ? `Message showing: “${screen.message}”` : 'No message is showing.',
    ...reasons.map(why => `Greyed out until: ${why} (${refused.filter(entry => entry.why === why).slice(0, 8).map(entry => entry.label).join('; ')}${refused.filter(entry => entry.why === why).length > 8 ? '; and more' : ''})`),
  ].join('\n')
}

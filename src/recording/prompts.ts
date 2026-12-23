import type { LiveState } from './types'

export const reason = (error: unknown) => error instanceof Error ? error.message : String(error)

export type StartCheck = {
  /** The take this one continues, when it does. */
  previous: { name: string } | null
  /** Nothing that makes a sound is on. */
  silent: boolean
  /** A display is shown and this has not been explained yet. */
  display: boolean
  globalKeys: boolean; screenControls: boolean
  /** Whether the session keeps this window out of screen recordings. */
  shield: boolean
  minimize: boolean
  exporting: boolean
}

/** What to tell someone before a take starts, or null when it can start straight away. */
export function startPrompt({ previous, silent, display, globalKeys, screenControls, shield, minimize, exporting }: StartCheck) {
  const notes = [
    previous && 'The new footage will follow “' + previous.name + '” in a longer copy. The original file stays in place.',
    silent && 'No microphone or system audio is on, so this recording will have no sound.',
    display && !globalKeys && `Use Stop & save in MiniVidCut to end the recording. ${screenControls && shield ? "MiniVidCut is excluded." : "The app window may appear in the recording."} Notifications will be recorded.`,
    display && globalKeys && `${minimize ? 'MiniVidCut minimizes while your display is recorded.' : shield ? 'MiniVidCut stays open but is left out of the recording.' : 'MiniVidCut stays open and will be visible in the recording.'} From any app, Ctrl + Shift + F9 stops and saves, and Ctrl + Shift + F10 marks a moment. Notifications that appear will be recorded.`,
    exporting && 'An export is still running. It uses the same encoder, so the recording may fall behind.',
  ].filter(Boolean)
  if (!notes.length) return null
  return {
    title: previous ? 'Continue recording?' : silent ? 'Record without sound?' : display ? 'Record your display?' : 'Record during an export?',
    body: notes.join(' '),
    confirm: previous ? 'Continue recording' : 'Start recording',
  }
}

/** Whether turning this destination off would end the stream, because it is the last one sending. */
export const endsStream = (live: LiveState, on: boolean) =>
  live.on && !on && live.destinations.filter(item => item.on && item.state !== 'failed').length === 1

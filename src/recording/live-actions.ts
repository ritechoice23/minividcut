import { recorder } from './client'
import type { LiveActions } from './Live'
import type { Question } from './parts'
import { endsStream, reason } from './prompts'
import type { Session } from './types'

/** What the Live tab can do. Ending the stream, directly or by turning off its last destination, asks first. */
export function liveActions({ session, accept, run, ask }: {
  session: Session; accept: (next: Session) => void
  run: (work: Promise<Session>) => Promise<Session | null>; ask: (question: Question) => void
}): LiveActions {
  const recordingGoesOn = session.phase === 'recording' || session.phase === 'paused' ? ' The recording goes on.' : ''
  return {
    // A link that is wrong is explained beside the box it was pasted into, not in the corner.
    add: link => recorder.liveAdd(link).then(next => { accept(next); return null }, problem => reason(problem)),
    addChannels: (channels, details) => recorder.liveAddYouTube(channels, details).then(next => { accept(next); return null }, problem => reason(problem)),
    details: (id, details) => recorder.liveDetails(id, details).then(next => { accept(next); return null }, problem => reason(problem)),
    remove: id => void run(recorder.liveRemove(id)),
    rename: (id, name) => void run(recorder.liveRename(id, name)),
    toggle: (id, on) => {
      const destination = session.live.destinations.find(item => item.id === id)
      // Turning off the last one that is sending ends the stream, so that is asked like End stream.
      if (!endsStream(session.live, on)) { void run(recorder.liveToggle(id, on)); return }
      ask({
        title: 'End the stream?', body: `${destination?.name ?? 'This'} is the only destination still on, so turning it off ends the stream.${recordingGoesOn}`,
        actions: [{ label: 'Stay live', run: () => {} }, { label: 'End stream', primary: true, run: () => void run(recorder.liveToggle(id, false)) }],
      })
    },
    quality: quality => void run(recorder.liveQuality(quality)),
    start: async () => { await run(recorder.liveStart()) },
    end: () => ask({
      title: 'End the stream?', body: `Viewers on every destination see it end.${recordingGoesOn}`,
      actions: [{ label: 'Stay live', run: () => {} }, { label: 'End stream', primary: true, run: () => void run(recorder.liveEnd()) }],
    }),
  }
}

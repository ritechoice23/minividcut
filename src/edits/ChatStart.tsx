import { AudioLines, Captions, Clapperboard, ScanSearch, Scissors, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'

export type Starter = { name: string; hint: string; icon: ReactNode; run: () => void }
export const STARTER_ICONS = {
  finish: <Sparkles size={16} aria-hidden="true" />, tighten: <Scissors size={16} aria-hidden="true" />, several: <Clapperboard size={16} aria-hidden="true" />,
  captions: <Captions size={16} aria-hidden="true" />, opening: <AudioLines size={16} aria-hidden="true" />, review: <ScanSearch size={16} aria-hidden="true" />,
}

/** What an empty chat shows: the jobs people ask for most, one press away. */
export function ChatStart({ empty, starters, onAdd }: { empty: boolean; starters: readonly Starter[]; onAdd: () => void }) {
  return <div className="chat-start">
    <h2>{empty ? 'Start with your footage' : 'What should we make of this?'}</h2>
    <p>{empty ? 'Add a video, then tell me what you want from it.' : 'Say it in your own words, or start with one of these. You check every change before it is kept.'}</p>
    {empty ? <button type="button" className="button primary small" onClick={onAdd}>Add media</button>
      : <ul>{starters.map(starter => <li key={starter.name}><button type="button" onClick={starter.run}>
        <span className="tool-icon">{starter.icon}</span><span><b>{starter.name}</b><small>{starter.hint}</small></span></button></li>)}</ul>}
  </div>
}

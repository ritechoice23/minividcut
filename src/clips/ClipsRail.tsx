// The tool rail down the left of Clips: Find Clips and the buttons that open each panel.
import { Film, LoaderCircle, Sparkles } from 'lucide-react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { Panel } from './editor-shared'
import { selectHasSource, useSession } from './session-store'

export type ClipsRailProps = {
  busy: boolean
  canOpenPanels: boolean
  folderSearch: { request: string; limit: number; total: number; } | null
  momentRunning: boolean
  momentsOpen: boolean
  multipleVideos: boolean
  panel: "videos" | "captions" | "transcript" | "design" | "music" | "bookends" | "frame" | "color"
  items: { id: Exclude<Panel, null>; label: string; icon: ReactNode; badge?: number; busy?: boolean; }[]
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  togglePanel: (next: Exclude<Panel, null>) => void
}

export function ClipsRail(props: ClipsRailProps) {
  const {
    busy, canOpenPanels, folderSearch, momentRunning, momentsOpen, multipleVideos, panel, items, setMomentsOpen,
    togglePanel,
  } = props
  const loading = useSession(state => state.loading)
  const hasSource = useSession(selectHasSource)
  return (
    <nav className="rail" aria-label="Tools">
      {multipleVideos && <button id="rail-videos" className="rail-button" aria-pressed={!momentsOpen && panel === 'videos'}
        aria-controls="videos-panel" disabled={!canOpenPanels} onClick={() => togglePanel('videos')}>
        <Film size={19} /><span>Videos</span>
      </button>}
      <button id="rail-smart-split" className="rail-button" aria-pressed={momentsOpen} aria-controls="find-panel" aria-expanded={momentsOpen}
        disabled={!hasSource || loading} title="Find Clips: search with AI or split by time (/)"
        onClick={() => setMomentsOpen(open => !open)}>
        {momentRunning || folderSearch ? <LoaderCircle size={19} className="spin" /> : <Sparkles size={19} />}
        <span>Find Clips</span>
      </button>
      {items.map(item => <button key={item.id} id={`rail-${item.id}`} className="rail-button" aria-pressed={!momentsOpen && panel === item.id}
        aria-controls={`${item.id}-panel`} disabled={!canOpenPanels || ((item.id === 'design' || item.id === 'bookends') && busy)}
        onClick={() => togglePanel(item.id)}>
        {item.busy ? <LoaderCircle size={19} className="spin" /> : item.icon}
        <span>{item.label}</span>
        {item.badge !== undefined && <em className="rail-badge">{item.badge}</em>}
      </button>)}
    </nav>
  )
}

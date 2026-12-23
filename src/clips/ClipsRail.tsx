// The tool rail down the left of Clips: Find Clips and the buttons that open each panel.
import { Film, LoaderCircle, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Panel } from './editor-shared'
import { selectHasSource, useSession } from './session-store'
import { setMomentsOpen, useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useCanOpenPanels } from './derived'
import { useFind } from './find-store'
import { clipActions } from './action-registry'

export type ClipsRailProps = {
  multipleVideos: boolean
  items: { id: Exclude<Panel, null>; label: string; icon: ReactNode; badge?: number; busy?: boolean; }[]
}

export function ClipsRail(props: ClipsRailProps) {
  const { multipleVideos, items } = props
  const { togglePanel } = clipActions
  const momentRunning = useFind(state => state.momentRunning)
  const folderSearch = useFind(state => state.folderSearch)
  const canOpenPanels = useCanOpenPanels()
  const busy = useExportState(selectBusy)
  const panel = useUi(state => state.panel)
  const momentsOpen = useUi(state => state.momentsOpen)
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

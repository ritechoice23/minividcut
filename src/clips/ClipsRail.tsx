// The tool rail down the left of Clips: Find Clips and the buttons that open each panel.
import { AudioLines, Clapperboard, Crop, Film, Layers, LoaderCircle, Music2, Palette, Sparkles, Subtitles } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Panel } from './editor-shared'
import { selectHasSource, useSession } from './session-store'
import { setMomentsOpen, useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useCanOpenPanels } from './derived'
import { useFind } from './find-store'
import { clipActions } from './action-registry'
import { useCaptionsRunning } from './caption-store'
import { useSpeech } from './speech-store'

export type ClipsRailProps = {
  multipleVideos: boolean
  /** How many design layers show on the current clip or range, for the Design button's badge. */
  designCount: number
}

export function ClipsRail(props: ClipsRailProps) {
  const { multipleVideos, designCount } = props
  const captionsRunning = useCaptionsRunning()
  const listening = useSpeech(state => state.listening)
  const items: { id: Exclude<Panel, null>; label: string; icon: ReactNode; badge?: number; busy?: boolean }[] = [
    { id: 'captions', label: 'Captions', icon: <Subtitles size={19} />, busy: captionsRunning },
    { id: 'transcript', label: 'Transcript', icon: <AudioLines size={19} />, busy: listening !== null },
    { id: 'design', label: 'Design', icon: <Layers size={19} />, badge: designCount || undefined },
    { id: 'music', label: 'Music', icon: <Music2 size={19} /> },
    { id: 'bookends', label: 'Intro/Outro', icon: <Clapperboard size={19} /> },
    { id: 'frame', label: 'Frame', icon: <Crop size={19} /> },
    { id: 'color', label: 'Color', icon: <Palette size={19} /> },
  ]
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

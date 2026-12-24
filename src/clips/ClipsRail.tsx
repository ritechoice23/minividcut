// The tool rail down the left of Clips: Find Clips and the buttons that open each panel.
import { AudioLines, Clapperboard, Crop, Film, Layers, Music2, Palette, Sparkles, Subtitles } from 'lucide-react'
import { ToolRail, type RailItem } from '../ui/ToolRail'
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
  const { togglePanel } = clipActions
  const momentRunning = useFind(state => state.momentRunning)
  const folderSearch = useFind(state => state.folderSearch)
  const canOpenPanels = useCanOpenPanels()
  const busy = useExportState(selectBusy)
  const panel = useUi(state => state.panel)
  const momentsOpen = useUi(state => state.momentsOpen)
  const loading = useSession(state => state.loading)
  const hasSource = useSession(selectHasSource)
  const tool = (id: Exclude<Panel, null>, label: string, icon: RailItem['icon'], more: Partial<RailItem> = {}): RailItem => ({
    id, label, icon, on: !momentsOpen && panel === id, controls: `${id}-panel`, onClick: () => togglePanel(id), ...more, disabled: !canOpenPanels || more.disabled,
  })
  return <ToolRail label="Tools" first="smart-split" items={[
    {
      id: 'smart-split', label: 'Find Clips', icon: Sparkles, on: momentsOpen, controls: 'find-panel', title: 'Find Clips: search with AI or split by time (/)',
      busy: momentRunning || !!folderSearch, disabled: !hasSource || loading, onClick: () => setMomentsOpen(open => !open),
    },
    ...(multipleVideos ? [tool('videos', 'Videos', Film)] : []),
    tool('captions', 'Captions', Subtitles, { busy: captionsRunning }),
    tool('transcript', 'Transcript', AudioLines, { busy: listening !== null }),
    tool('design', 'Design', Layers, { badge: designCount || undefined, disabled: busy }),
    tool('music', 'Music', Music2),
    tool('bookends', 'Intro/Outro', Clapperboard, { disabled: busy }),
    tool('frame', 'Frame', Crop),
    tool('color', 'Color', Palette),
  ]} />
}

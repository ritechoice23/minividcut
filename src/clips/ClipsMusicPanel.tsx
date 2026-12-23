// // The Music panel: the project's or the selected clip's music and its mix.
import { validRange, type Clip, type Range } from '../clip'
import type { KainoCollection, Music } from '../music'
import { MusicMenu, type ImportedTrack } from '../MusicMenu'
import { closePanel } from './timeline-actions'
import { selectDuration, useSession } from './session-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useDisabled, usePlayerPlaying } from './derived'
import { useCanMixPreview, useMusicPath } from './music-store'

export type ClipsMusicPanelProps = {
  changeMusic: (scope: "project" | "clip", music: Music | null | undefined, path?: string, mix?: boolean) => void
  changeMusicMix: (scope: "project" | "clip", music: Music | null | undefined) => void
  importedTracks: ImportedTrack[]
  importMusic: (path: string, scope: "project" | "clip") => Promise<void>
  musicSourceRevision: number
  playMusicMix: () => void
  refreshKainoTrack: (id: string, removed: boolean, collection?: KainoCollection) => void
  removeImportedMusic: (id: string) => void
}

export function ClipsMusicPanel(props: ClipsMusicPanelProps) {
  const {
    changeMusic, changeMusicMix, importedTracks, importMusic, musicSourceRevision, playMusicMix, refreshKainoTrack,
    removeImportedMusic,
  } = props
  const dragging = useSession(state => state.dragging)
  const duration = useSession(selectDuration)
  const range = useClipDocument(state => state.range)
  const projectMusic = useClipDocument(state => state.projectMusic)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const busy = useExportState(selectBusy)
  const playerPlaying = usePlayerPlaying()
  const disabled = useDisabled()
  const musicPath = useMusicPath()
  const canMixPreview = useCanMixPreview()
  return (
    <MusicMenu key={`music-${musicSourceRevision}`} project={projectMusic}
      clip={selectedClip ? { music: selectedClip.music, title: selectedClip.title || 'Selected clip' } : null}
      open={panel === 'music'} onClose={() => closePanel('music')}
      disabled={disabled || busy} canPreview={canMixPreview && Boolean(musicPath) && validRange(range, duration)}
      playing={playerPlaying} onPreview={playMusicMix} onChange={changeMusic} onMixChange={changeMusicMix}
      onKainoCacheChange={refreshKainoTrack} imports={importedTracks} musicPath={musicPath}
      dropActive={dragging} onImport={importMusic} onRemoveImport={removeImportedMusic} />
  )
}

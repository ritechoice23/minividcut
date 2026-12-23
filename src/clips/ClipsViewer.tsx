// The Clips video preview: the player, the framing and caption overlays on it, and the
// playback bar under it.
import { convertFileSrc } from '@tauri-apps/api/core'
import { FolderOpen, LoaderCircle } from 'lucide-react'
import type { Dispatch, PointerEvent, RefObject, SetStateAction } from 'react'
import { CaptionPreview } from '../CaptionPreview'
import type { CaptionCue, CaptionStyle } from '../captions'
import type { Clip } from '../clip'
import { clipColorCss } from '../clip-color'
import type { Draft } from '../clip-draft'
import type { DesignLayer } from '../design-layers'
import type { DesignEntry } from '../DesignMenu'
import { DesignPreview } from '../DesignPreview'
import { EditGuides } from '../EditGuides'
import { playbackClock } from '../editor-store'
import type { useSequenceCompositor } from '../sequence-compositor'
import { setSelectedDesignId } from './editor-shared'
import { ImportPrompt, Transport } from './ViewerParts'
import { selectDuration, selectHasSource, sourceRequest, useSession, videoElement } from './session-store'
import { setMuted, setNotice, setPlaying, setPreviewVolume, setVisibleHint, useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { setFormat } from '../app-store'
import { useClipName, useDisabled, useOutputFormat, useOutputFraming, useSelectedLocked } from './derived'

export type ClipsViewerProps = {
  activeCaptions: { cues: CaptionCue[]; style: CaptionStyle; } | undefined
  activeDesign: DesignLayer[]
  addDesignKey: string
  canMixPreview: boolean
  canPosition: boolean
  changeDesign: (entry: DesignEntry, next: DesignLayer) => void
  chooseVideo: (draft?: Draft) => Promise<void>
  clipFrames: Record<number, string>
  closeClipPreview: () => void
  compact: boolean
  designEntries: DesignEntry[]
  designImages: { images: Map<string, ImageBitmap>; missing: Set<string>; }
  editingCaptionJob: boolean
  endPan: () => void
  ignoreTimeUpdateUntil: RefObject<number>
  movePan: (event: PointerEvent<HTMLDivElement>) => void
  musicPath: string
  musicPlayer: RefObject<HTMLAudioElement | null>
  nextClip: Clip | undefined
  objectPosition: string
  playerPlaying: boolean
  playUntil: RefObject<number | null>
  previousClip: Clip
  resumeAfterSourceSwap: RefObject<boolean>
  saveCaptionStyle: (style: CaptionStyle) => void
  seek: (position: number, keepSequence?: boolean) => void
  seekPlayback: (offset: number) => void
  selectClip: (clip: Clip) => void
  selectedLayerId: string | null
  sequence: ReturnType<typeof useSequenceCompositor>
  sequenceActive: boolean
  sequenceKey: string
  setMusicPlayer: (audio: HTMLAudioElement | null) => void
  setPlaybackTime: (value: number) => void
  setPreviewAspect: Dispatch<SetStateAction<number>>
  showCaptionEditor: boolean
  startPan: (event: PointerEvent<HTMLDivElement>) => void
  stopSequence: () => void
  syncMusic: (force?: boolean) => void
  timelineDuration: number
  togglePlay: () => void
  toView: (time: number) => number
  useProxy: () => Promise<void>
}

export function ClipsViewer(props: ClipsViewerProps) {
  const {
    activeCaptions, activeDesign, addDesignKey, canMixPreview, canPosition, changeDesign, chooseVideo, clipFrames,
    closeClipPreview, compact, designEntries, designImages, editingCaptionJob, endPan, ignoreTimeUpdateUntil, movePan,
    musicPath, musicPlayer, nextClip, objectPosition, playerPlaying, playUntil, previousClip, resumeAfterSourceSwap,
    saveCaptionStyle, seek, seekPlayback, selectClip, selectedLayerId, sequence, sequenceActive, sequenceKey,
    setMusicPlayer, setPlaybackTime, setPreviewAspect, showCaptionEditor, startPan, stopSequence, syncMusic,
    timelineDuration, togglePlay, toView, useProxy,
  } = props
  const disabled = useDisabled()
  const selectedLocked = useSelectedLocked()
  const format = useOutputFormat()
  const framing = useOutputFraming()
  const clipName = useClipName()
  const selectedClip = useClipDocument(selectSelectedClip)
  const busy = useExportState(selectBusy)
  const panel = useUi(state => state.panel)
  const guide = useUi(state => state.guide)
  const panning = useUi(state => state.panning)
  const muted = useUi(state => state.muted)
  const previewVolume = useUi(state => state.previewVolume)
  const source = useSession(state => state.source)
  const previewPath = useSession(state => state.previewPath)
  const preview = useSession(state => state.preview)
  const loading = useSession(state => state.loading)
  const linkProgress = useSession(state => state.linkProgress)
  const dragging = useSession(state => state.dragging)
  const duration = useSession(selectDuration)
  const hasSource = useSession(selectHasSource)
  const video = videoElement
  return (
    <section className="viewer" aria-label="Video preview">
      <div className={`stage ${format} ${dragging ? 'dragging' : ''}`}>
        {hasSource ? (
          <>
            {[previousClip, nextClip].map((clip, side) => clip && <button key={side ? 'next' : 'previous'} className={`neighbor ${side ? 'next' : 'previous'}`}
              title={`${side ? 'Next' : 'Previous'} clip · ${clipName(clip)}`} disabled={disabled}
              onClick={() => selectClip(clip)}>
              <span className="neighbor-frame">{clipFrames[clip.start] && <img alt="" src={clipFrames[clip.start]}
                style={{ objectFit: framing === 'fill' ? 'cover' : 'contain', objectPosition, filter: clipColorCss(clip) }} />}</span>
              <span className="neighbor-title">{clipName(clip)}</span>
            </button>)}
            <div className={`canvas ${format} ${canPosition ? 'can-pan' : ''} ${panning ? 'panning' : ''}`}
              onPointerDown={sequenceActive ? undefined : startPan} onPointerMove={movePan} onLostPointerCapture={endPan}>
              {preview !== 'preparing' && preview !== 'unavailable' && (
                <video key={`${sourceRequest.current}:${previewPath}`} ref={video} className={framing} src={convertFileSrc(previewPath)} muted={muted}
                  preload="auto" playsInline hidden={Boolean(sequence.path)} style={{ objectPosition, filter: clipColorCss(selectedClip) }}
                  onClick={canPosition ? undefined : togglePlay}
                  onLoadedMetadata={event => {
                    const { videoWidth, videoHeight } = event.currentTarget
                    setPreviewAspect(videoHeight > 0 ? videoWidth / videoHeight : 0)
                    event.currentTarget.currentTime = Math.min(playbackClock.get(), event.currentTarget.duration)
                    if (resumeAfterSourceSwap.current) {
                      resumeAfterSourceSwap.current = false
                      void event.currentTarget.play().catch(() => setPlaying(false))
                    }
                  }}
                  onTimeUpdate={event => {
                    if (performance.now() < ignoreTimeUpdateUntil.current) return
                    const player = event.currentTarget
                    const stop = playUntil.current
                    if (!player.paused && stop !== null && player.currentTime >= stop) {
                      player.pause()
                      seek(stop)
                    } else setPlaybackTime(Math.min(duration, player.currentTime))
                    syncMusic()
                  }}
                  onPlay={() => setPlaying(true)} onPlaying={() => syncMusic(true)}
                  onSeeking={() => musicPlayer.current?.pause()} onSeeked={() => syncMusic(true)}
                  onWaiting={() => musicPlayer.current?.pause()}
                  onPause={() => { setPlaying(false); musicPlayer.current?.pause() }}
                  onEnded={() => { setPlaying(false); musicPlayer.current?.pause() }}
                  onError={() => void useProxy()}
                />
              )}
              {musicPath && canMixPreview && <audio key={musicPath} ref={setMusicPlayer}
                src={convertFileSrc(musicPath)} preload="metadata" loop
                onLoadedMetadata={() => syncMusic(true)}
                onError={() => setNotice('This track could not play in preview. You can still export it.')} />}
              {!sequence.path && activeCaptions && activeCaptions.cues.length > 0 && preview !== 'preparing' && preview !== 'unavailable' &&
                <CaptionPreview key={previewPath} track={activeCaptions} format={format} video={video}
                  editable={showCaptionEditor && !editingCaptionJob} onStyle={saveCaptionStyle} />}
              {sequence.stage}
              {!sequence.path && activeDesign.length > 0 && <DesignPreview key={`${addDesignKey}:${format}`} layers={activeDesign} images={designImages.images}
                format={format} selectedId={selectedLayerId} editable={panel === 'design' && !disabled && !busy}
                onSelect={setSelectedDesignId} onChange={next => {
                  const entry = designEntries.find(item => item.layer.id === next.id)
                  if (entry) changeDesign(entry, next)
                }} />}
              {guide !== 'off' && <EditGuides guide={guide} portrait={format === 'portrait'} />}
            </div>
            {!sequenceActive && (preview === 'preparing' || preview === 'unavailable') && <div className="stage-message">
              {preview === 'preparing' && <LoaderCircle size={24} className="spin" />}
              {preview === 'preparing' ? 'Preparing a playable preview…' : 'Preview unavailable. You can still set times and export.'}
            </div>}
            {sequence.preparing && <div className="stage-message" role="status">
              <LoaderCircle size={22} className="spin" /> Preparing full clip preview…
              <button className="button outline small" onClick={stopSequence}>Cancel</button>
            </div>}
          </>
        ) : (
          <ImportPrompt preparingLink={Boolean(linkProgress)} loading={loading} onBrowse={() => { setVisibleHint(null); void chooseVideo() }} />
        )}
        {dragging && <div className="drop-overlay"><FolderOpen size={28} /> {panel === 'music' ? 'Drop to import music' : 'Drop to open video'}</div>}
      </div>
      <Transport format={format} onFormat={setFormat} formatLocked={selectedLocked} disabled={disabled} onSeekBy={seekPlayback}
        preparing={sequence.preparing} playing={playerPlaying} onTogglePlay={togglePlay} playDisabled={!source || (!sequenceKey && !canMixPreview)}
        duration={compact ? timelineDuration : duration} toView={toView} onClosePreview={sequence.path ? closeClipPreview : null}
        hasSource={Boolean(source)} muted={muted} volume={previewVolume}
        onMuted={next => {
          setMuted(next)
          if (sequence.player.current) sequence.player.current.setMuted(next)
        }}
        onVolume={next => {
          setPreviewVolume(next)
          setMuted(false)
          if (sequence.player.current) sequence.player.current.setMuted(false)
        }} />
    </section>
  )
}

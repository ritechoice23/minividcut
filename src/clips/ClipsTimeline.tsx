// The Clips timeline: its toolbar, the ruler, the video, captions and music lanes, the clips
// and marks on them, and the status bar under it.
import { Film, Music2, Plus, Sparkles, Split } from 'lucide-react'
import { Fragment, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import type { ActivityJob } from '../ActivityPanel'
import type { CaptionCue } from '../captions'
import { clipDuration, clipSegments, keptDuration, keptParts, stamp, type Clip, type Range } from '../clip'
import { clipColor } from '../ClipRow'
import { EDITOR_HINTS } from '../editor-guidance'
import { MarkerFlags } from '../MarkerFlags'
import type { Moment } from '../moments'
import type { Music, MusicTrack } from '../music'
import { SoundLane } from '../SoundLane'
import { timelineTime } from '../timeline'
import { visiblePieces } from '../timeline-axis'
import { Waveform } from '../Waveform'
import { WordsLane } from '../WordsLane'
import { musicTrackName, type Panel } from './editor-shared'
import { momentKey } from './FindPanel'
import { AccessibleScrubber, TimelinePlayhead } from './playback'
import { SectionReview, TimelineStatus, TimelineToolbar } from './TimelineParts'
import { selectDuration, selectHasSource, useSession, videoElement } from './session-store'
import { closeToolbarMenu, setDragRanges, setGrabbingTimeline, setNotice, setShowGaps, setTimelineStart, setTimelineZoom, setToolbarMenu, setVisibleHint, useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useSpeech } from './speech-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { redoEdit, undoEdit } from './edit-actions'
import { useClipName, useDisabled, useExportSummary, useHasKeptEdit, useSelectedLocked, useTrimDisabled } from './derived'

export type ClipsTimelineProps = {
  activeJob: ActivityJob
  activeMusic: Music | null
  activityJobs: ActivityJob[]
  addClip: () => void
  canCloseGaps: boolean
  canSaveRange: boolean
  canTrim: boolean
  clipEdgeDrag: RefObject<{ clip: Clip; side: "start" | "end"; axisPointer: number; value: number; recorded: boolean; } | null>
  compact: boolean
  deletedRanges: Range[]
  editBoundary: (side: keyof Range, value: number, original?: Range) => boolean
  editingCaptionJob: boolean
  filmTiles: { time: number; index: number; left: number; }[]
  finishTrackDrag: (event: PointerEvent<HTMLDivElement>) => void
  footerRedo: boolean
  footerUndo: boolean
  frames: Record<string, string>
  inView: (value: number) => boolean
  labelRowCount: number
  labelRowOf: Map<number, number>
  linkPercent: number | undefined
  listenToVideoStable: () => undefined
  markOnScreen: (at: number) => boolean
  moments: Moment[]
  moveClipEdgeDrag: (event: PointerEvent) => void
  moveTrackDrag: (event: PointerEvent<HTMLDivElement>) => void
  musicMarks: { key: string; clip: Clip; start: number; end: number; first: boolean; own: boolean; name: string; }[]
  musicPath: string
  musicTrack: MusicTrack | undefined
  nextStep: "split" | "export" | "import" | "transcribe" | "tighten"
  overlaps: { start: number; end: number; }[]
  overviewTiles: { index: number; time: number; left: number; }[]
  pct: (value: number) => number
  playheadOffset: RefObject<number>
  previewMoment: (moment: Moment) => void
  removeMarkId: (id: string) => void
  renameMark: (id: string, label: string) => void
  resetRange: () => void
  resetTimeline: () => void
  reviewed: Range | undefined
  reviewSection: (parts: Range[], index: number) => void
  scrollEcho: RefObject<number | null>
  scrub: (event: PointerEvent, edge?: keyof Range, offset?: number) => void
  seek: (position: number, keepSequence?: boolean) => void
  seekFromRuler: (event: PointerEvent<HTMLDivElement>) => void
  seekTimeline: (time: number) => void
  selectClip: (clip: Clip) => void
  showHint: boolean
  soundPeaks: number[]
  startClipEdgeDrag: (event: PointerEvent, clip: Clip, side: "start" | "end") => void
  startPlayheadDrag: (event: PointerEvent) => void
  startScrub: (event: PointerEvent, edge?: keyof Range) => void
  startTrackDrag: (event: PointerEvent<HTMLDivElement>) => void
  status: string
  stopSequence: () => void
  timelineBody: RefObject<HTMLDivElement | null>
  timelineCues: CaptionCue[]
  timelineDrag: RefObject<{ x: number; start: number; width: number; moved: boolean; } | null>
  timelineDuration: number
  timelinePanned: RefObject<boolean>
  timelinePeaks: number[]
  timelineScroll: RefObject<HTMLDivElement | null>
  togglePanel: (next: Exclude<Panel, null>) => void
  toView: (time: number) => number
  track: RefObject<HTMLDivElement | null>
  trimDrag: RefObject<{ range: Range; offset: number; } | null>
  trimSection: () => void
  viewRange: { start: number; end: number; }
  visibleTime: { start: number; end: number; span: number; maxStart: number; }
  zoomTimelineTo: (requested: number) => void
}

export function ClipsTimeline(props: ClipsTimelineProps) {
  const {
    activeJob, activeMusic, activityJobs, addClip, canCloseGaps, canSaveRange, canTrim, clipEdgeDrag, compact,
    deletedRanges, editBoundary, editingCaptionJob, filmTiles, finishTrackDrag, footerRedo, footerUndo, frames, inView,
    labelRowCount, labelRowOf, linkPercent, listenToVideoStable, markOnScreen, moments, moveClipEdgeDrag,
    moveTrackDrag, musicMarks, musicPath, musicTrack, nextStep, overlaps, overviewTiles, pct, playheadOffset,
    previewMoment, removeMarkId, renameMark, resetRange, resetTimeline, reviewed, reviewSection, scrollEcho, scrub,
    seek, seekFromRuler, seekTimeline, selectClip, showHint, soundPeaks, startClipEdgeDrag, startPlayheadDrag,
    startScrub, startTrackDrag, status, stopSequence, timelineBody, timelineCues, timelineDrag, timelineDuration,
    timelinePanned, timelinePeaks, timelineScroll, togglePanel, toView, track, trimDrag, trimSection, viewRange,
    visibleTime, zoomTimelineTo,
  } = props
  const disabled = useDisabled()
  const selectedLocked = useSelectedLocked()
  const trimDisabled = useTrimDisabled()
  const hasKeptEdit = useHasKeptEdit()
  const clipName = useClipName()
  const summary = useExportSummary()
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const sections = useClipDocument(state => state.sections)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const marks = useClipDocument(state => state.marks)
  const selectedClip = useClipDocument(selectSelectedClip)
  const listening = useSpeech(state => state.listening)
  const cancelingExport = useExportState(state => state.cancelingExport)
  const preparingExportArtwork = useExportState(state => state.preparingExportArtwork)
  const busy = useExportState(selectBusy)
  const notice = useUi(state => state.notice)
  const toolbarMenu = useUi(state => state.toolbarMenu)
  const timelineZoom = useUi(state => state.timelineZoom)
  const grabbingTimeline = useUi(state => state.grabbingTimeline)
  const snapAt = useUi(state => state.snapAt)
  const source = useSession(state => state.source)
  const linkProgress = useSession(state => state.linkProgress)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const duration = useSession(selectDuration)
  const hasSource = useSession(selectHasSource)
  const video = videoElement
  return (
    <section className="timeline" aria-label="Timeline">
      <TimelineToolbar loadingNote={source?.partial ? linkProgress ? `Ready to ${stamp(duration)} · still loading${linkPercent === undefined ? '' : ` (${linkPercent}%)`}` : `Footage available to ${stamp(duration)}` : null}
        onUndo={undoEdit} onRedo={redoEdit} canTrim={canTrim} onTrim={trimSection} trimDisabled={trimDisabled}
        rangeLength={canSaveRange ? clipDuration(viewRange.end - viewRange.start) : ''} editBoundary={editBoundary} onResetRange={resetRange}
        selectedLocked={selectedLocked} addDisabled={trimDisabled || !canSaveRange || editingCaptionJob} onAddClip={addClip}
        disabled={disabled} zoom={timelineZoom} onZoom={zoomTimelineTo}
        menuOpen={toolbarMenu === 'timeline'} onMenu={() => setToolbarMenu(current => current === 'timeline' ? null : 'timeline')}
        onCloseMenu={closeToolbarMenu} onResetTimeline={resetTimeline} />
      <div className="timeline-grid" style={{ '--label-rows': labelRowCount } as CSSProperties}>
        <div className="lane-labels">
          <span>Time</span><span>Video</span><span>Captions</span><span>Music</span>
          {canCloseGaps && <button type="button" className="gap-toggle" aria-pressed={compact}
            aria-label="Close timeline gaps" title={compact ? 'Show gaps and original footage' : 'Close gaps and preview the result'}
            onClick={() => {
              video.current?.pause()
              stopSequence()
              setShowGaps(compact)
              setTimelineZoom(1)
              setTimelineStart(0)
            }}><Split size={12} />{compact ? 'Joined' : 'Source'}</button>}
        </div>
        <div className="timeline-body" ref={timelineBody}>
          {hasSource && <MarkerFlags marks={marks} pct={pct} shown={markOnScreen} clock={at => stamp(at, true)} disabled={disabled || busy}
            onSeek={seek} onRename={renameMark} onRemove={removeMarkId} />}
          {snapAt !== null && <div className="snap-guide" aria-hidden="true" style={{ left: `${100 * (snapAt - visibleTime.start) / visibleTime.span}%` }} />}
          <div className={`ruler ${hasSource ? 'seekable' : ''}`} aria-hidden="true" onPointerDown={seekFromRuler}>{[0, 1, 2, 3, 4, 5].map(step => <span key={step}>{duration
            ? stamp(timelineTime(visibleTime.start, visibleTime.span, step / 5), visibleTime.span < 5)
            : step === 0 ? '00:00:00' : ''}</span>)}</div>
          <div className="clip-labels">
            {moments.filter(moment => pct(moment.end) > pct(moment.start)
              && !clips.some(clip => clip.start === moment.start && clip.end === moment.end)).map(moment =>
              <button key={momentKey(moment)} className="clip-label ghost" disabled={disabled}
                title={`Suggestion · ${moment.text}`}
                style={{ left: `${pct(moment.start)}%`, width: `calc(${Math.max(0, pct(moment.end) - pct(moment.start))}% - 2px)` }}
                onClick={() => previewMoment(moment)}><Sparkles size={11} /><span className="clip-label-text">#{moments.indexOf(moment) + 1} · {moment.text}</span></button>)}
            {clips.map((clip, index) => {
                if (pct(clip.end) <= pct(clip.start)) return null
                const left = pct(clip.start)
                const width = pct(clip.end) - left
                const length = clipDuration(keptDuration(hasKeptEdit ? keptParts(clip, keptRanges, duration) : clipSegments(clip)))
                return <button key={clip.id} data-clip-id={clip.id} className={`clip-label${clip.id === selectedId ? ' selected' : ''}`}
                  disabled={disabled} aria-pressed={clip.id === selectedId} title={`${clipName(clip)} · ${length} · ${stamp(clip.start, true)} – ${stamp(clip.end, true)}`}
                  style={{ left: `${left}%`, width: `calc(${Math.max(0, width)}% - 2px)`, '--clip-color': clipColor(clip.id), '--label-row': labelRowOf.get(clip.id) ?? 0 } as CSSProperties}
                  onClick={() => selectClip(clip)}><span className="clip-label-text">{String(index + 1).padStart(2, '0')} · {clipName(clip)} · {length}</span></button>
              })}
          </div>
          <div className={`track ${hasSource ? 'loaded' : ''} ${grabbingTimeline ? 'grabbing' : ''}`} ref={track}
            onPointerDown={startTrackDrag} onPointerMove={moveTrackDrag} onPointerUp={finishTrackDrag}
            onLostPointerCapture={() => { timelineDrag.current = null; setGrabbingTimeline(false) }}>
            {hasSource ? (
              <>
                <div className="filmstrip" aria-hidden="true">{filmTiles.map(tile => {
                  const overview = overviewTiles[Math.min(9, Math.floor(tile.time / duration * 10))]
                  const frame = frames[tile.time] || frames[overview?.time]
                  return <div className="frame-tile" key={tile.index} style={{ left: `${tile.left}%` }}>
                    {frame && <img draggable={false} alt="" src={frame} />}
                  </div>
                })}</div>
                {clips.flatMap(clip => visiblePieces(clip, toView).map((segment, index, all) => ({ clip, segment, index, all })))
                  .filter(({ segment }) => pct(segment.end) > pct(segment.start))
                  .map(({ clip, segment, index, all }) => <Fragment key={`${clip.id}-${index}`}>
                    <div className={`clip-box ${clip.id === selectedId ? 'selected' : ''}`}
                      style={{ left: `${pct(segment.start)}%`, width: `${pct(segment.end) - pct(segment.start)}%`, '--clip-color': clipColor(clip.id) } as CSSProperties} />
                    {index > 0 && inView(segment.start) && <div className="cut-notch" title="Cut point — this part is skipped on export"
                      style={{ left: `${pct(all[index - 1].end)}%`, borderColor: clipColor(clip.id) }} />}
                  </Fragment>)}
                {overlaps.map(overlap => pct(overlap.end) > pct(overlap.start) && <div key={overlap.start} className="overlap-line"
                  title="Overlapping clips" style={{ left: `${pct(overlap.start)}%`, width: `${pct(overlap.end) - pct(overlap.start)}%` }} />)}
                {deletedRanges.map(gap => pct(gap.end) > pct(gap.start) && <div key={`deleted-${gap.start}`}
                  className="deleted-range" title="Removed from the video"
                  style={{ left: `${pct(gap.start)}%`, width: `${pct(gap.end) - pct(gap.start)}%` }} />)}
                <div className="range-shade" style={{ width: `${pct(range.start)}%` }} />
                <div className="range-shade right" style={{ width: `${100 - pct(range.end)}%` }} />
                {source?.partial && pct(duration) < 100 && <div className="unready-footage"
                  style={{ left: `${pct(duration)}%` }} role="img" aria-label={`Footage after ${stamp(duration)} is still loading`}
                  onPointerDown={event => { event.stopPropagation(); setNotice('This footage is still loading.') }}>
                  Still loading
                </div>}
                <div className="selection" style={{ left: `${pct(range.start)}%`, width: `${pct(range.end) - pct(range.start)}%` }} />
                {moments.filter(moment => pct(moment.end) > pct(moment.start) && !clips.some(clip => clip.start === moment.start && clip.end === moment.end)).map(moment =>
                  <div className="moment-mark" key={momentKey(moment)} aria-hidden="true"
                    style={{ left: `${pct(moment.start)}%`, width: `${pct(moment.end) - pct(moment.start)}%` }} />)}
                {[...new Set(sections.flatMap(section => [section.start, section.end]))].filter(point => point > 0 && point < duration && inView(point)).map(point =>
                  <div className="section-mark" key={point} style={{ left: `${pct(point)}%` }} />)}
                {(['start', 'end'] as const).filter(edge => inView(range[edge])).map(edge => <button key={edge} className={`handle ${edge}`} disabled={trimDisabled}
                  aria-label={edge === 'start' ? 'Drag trim start' : 'Drag trim end'}
                  data-tight={pct(range.end) - pct(range.start) < 5}
                  style={{ left: `clamp(0px, calc(${pct(range[edge])}% - ${edge === 'end' ? 11 : 0}px), calc(100% - 11px))` }}
                  onPointerDown={event => startScrub(event, edge)}
                  onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event, edge) }}
                  onLostPointerCapture={() => { trimDrag.current = null }}
                  onKeyDown={event => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                    event.preventDefault()
                    const change = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 0.1)
                    const value = Math.max(0, Math.min(duration, range[edge] + change))
                    if (editBoundary(edge, value)) seek(value)
                  }}><span /></button>)}
                {selectedClip && !selectedLocked && !busy && (['start', 'end'] as const)
                  .filter(side => inView(selectedClip[side])).map(side => <button key={`clip-${side}`}
                    className={`handle clip-edge ${side}`} aria-label={`Drag clip ${side} to trim`}
                    title={`Drag to trim the clip's ${side}`}
                    style={{ left: `clamp(0px, calc(${pct(selectedClip[side])}% - ${side === 'end' ? 11 : 0}px), calc(100% - 11px))` }}
                    onPointerDown={event => startClipEdgeDrag(event, selectedClip, side)}
                    onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) moveClipEdgeDrag(event) }}
                    onLostPointerCapture={() => { clipEdgeDrag.current = null; setDragRanges(null) }}><span /></button>)}
                <TimelinePlayhead pct={pct} inView={inView} onDrag={startPlayheadDrag}
                  onMove={event => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event, undefined, playheadOffset.current)
                  }} />
              </>
            ) : <span className="empty-track"><Film size={16} /> Open a video to see its frames here</span>}
          </div>
          <div className="lane sound-lane" title={hasSource ? soundPeaks.length ? 'The video’s own sound' : 'This video has no sound' : undefined}>
            {hasSource && <SoundLane peaks={timelinePeaks} duration={compact ? timelineDuration : duration} view={visibleTime} range={viewRange}
              highlight={Boolean(selectedClip || reviewed || range.start > 0 || range.end < duration)} />}
          </div>
          <WordsLane cues={timelineCues} viewStart={visibleTime.start} viewEnd={visibleTime.end}
            rangeStart={viewRange.start} rangeEnd={viewRange.end}
            highlight={Boolean(selectedClip || reviewed || range.start > 0 || range.end < duration)}
            hasSource={hasSource} disabled={disabled} listening={listening}
            onSeek={seekTimeline} onListen={listenToVideoStable} />
          <div className="lane music-lane">
            {musicMarks.length ? musicMarks.filter(mark => pct(mark.end) > pct(mark.start)).map(mark =>
              <button key={mark.key} data-clip-id={mark.clip.id} className={`music-mark${mark.own ? ' own' : ''}${mark.clip.id === selectedId ? ' selected' : ''}`}
                disabled={disabled} style={{ left: `${pct(mark.start)}%`, width: `${pct(mark.end) - pct(mark.start)}%`, '--clip-color': clipColor(mark.clip.id) } as CSSProperties}
                title={`${clipName(mark.clip)} · ${mark.name} · ${mark.own ? 'music for this clip' : 'music for all clips'}`}
                onClick={() => { selectClip(mark.clip); togglePanel('music') }}>
                {mark.first && <><Music2 size={11} /> {mark.name}</>}
              </button>)
            : activeMusic && musicPath ? <>
              <Waveform className="music-lane-wave" readOnly path={musicPath} duration={0} position={0} inPoint={0} onInPoint={() => {}} />
              <button className="lane-tag" onClick={() => togglePanel('music')}><Music2 size={12} /> {musicTrack ? musicTrackName(musicTrack) : 'Music'} · {activeMusic.volume}%</button>
            </> : hasSource && <button className="lane-empty" disabled={disabled} onClick={() => togglePanel('music')}><Plus size={13} /> Add music</button>}
          </div>
          {source && <AccessibleScrubber duration={compact ? timelineDuration : duration} seek={seekTimeline} toView={toView} />}
        </div>
      </div>
      {timelineZoom > 1 && <div ref={timelineScroll} className="timeline-pan" data-scrollbar="always" tabIndex={0} aria-label="Scroll timeline"
        onScroll={event => {
          const bar = event.currentTarget
          // Our own scrollLeft write echoing back. During a fast swipe it can arrive after newer
          // wheel pans and would drag the view back to the older position, making it jitter.
          const echo = scrollEcho.current
          scrollEcho.current = null
          if (echo !== null && Math.abs(bar.scrollLeft - echo) < 1.5) return
          const travel = bar.scrollWidth - bar.clientWidth
          if (!travel) return
          const start = bar.scrollLeft / travel * visibleTime.maxStart
          if (Math.abs(start - visibleTime.start) / visibleTime.maxStart <= 1 / travel) return
          timelinePanned.current = true
          setTimelineStart(start)
        }}><div style={{ width: `${timelineZoom * 100}%` }} /></div>}
      <SectionReview disabled={disabled} onReview={reviewSection} />
      <TimelineStatus hint={showHint ? nextStep === 'split' && sourceHasNoAudio ? 'Split this video by time or at the playhead.' : EDITOR_HINTS[nextStep] : null}
        onDismissHint={() => setVisibleHint(null)} notice={notice} onDismissNotice={() => setNotice('')}
        active={Boolean(activeJob)} status={status}
        progress={busy && !cancelingExport ? preparingExportArtwork ? undefined : summary?.percent : null}
        onUndo={footerUndo ? undoEdit : null} onRedo={footerRedo ? redoEdit : null} jobs={activityJobs} />
    </section>
  )
}

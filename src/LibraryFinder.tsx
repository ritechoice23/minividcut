import { useEffect, useMemo, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { LoaderCircle } from 'lucide-react'
import type { CaptionCue } from './captions'
import { AGENT_WINDOW_SECONDS, AgentFormatError, agentMessage, agentMeta, buildAgentPrompt, parseAgentClips, pickBest, windowCues } from './agents'
import type { Moment } from './moments'
import { momentCandidates, momentLimit, momentRequest, momentWindow, momentWorthy } from './moments'
import { readPreferences } from './preferences'
import { chooseShots, estimateRequests } from './folder-shots'
import type { Found, Pick, Spread } from './folder-shots'
import { joinPath, longDuration } from './library'
import type { Library } from './library'

const message = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.'
const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

type Progress = { done: number; total: number; name: string; detail: string }

export function LibraryFinder({ library, transcribing, searchRequest, onSearchDone, confirmLocal, onClose, onAdd, onOpenAiSettings }: {
  library: Library
  transcribing: boolean
  searchRequest: { request: string; limit: number; total: number } | null
  onSearchDone: () => void
  confirmLocal: () => Promise<boolean>
  onClose: () => void
  onAdd: (picks: Pick[]) => Promise<void>
  onOpenAiSettings: () => void
}) {
  const preferences = readPreferences(localStorage)
  const agentId = preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null
  const eligible = useMemo(() => library.videos.filter(video => video.transcript === 'done'), [library.videos])
  const [spread, setSpread] = useState<Spread>('best')
  const [stage, setStage] = useState<'form' | 'waiting' | 'running' | 'review'>('form')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [error, setError] = useState('')
  const [skipped, setSkipped] = useState(0)
  const [adding, setAdding] = useState(false)
  const canceled = useRef(false)
  const runningRequest = useRef(false)

  const requests = estimateRequests((transcribing ? library.videos : eligible).map(video => video.duration), AGENT_WINDOW_SECONDS)
  const names = useMemo(() => new Map(library.videos.map(video => [video.uuid, video.originalName])), [library.videos])

  const stop = () => {
    canceled.current = true
    if (agentId) void invoke('cancel_agent_job').catch(() => {})
  }

  const search = async () => {
    if (!searchRequest || runningRequest.current) return
    runningRequest.current = true
    const { request, limit, total } = searchRequest
    canceled.current = false
    setError('')
    setSkipped(0)
    setStage('running')
    // "from 5 hours" or "between 20 and 40 minutes" limits the search in every video.
    const topic = momentRequest(momentWindow(request, 1e9)?.rest ?? request)
    const seconds = momentLimit(request, limit)
    const perVideo = Math.min(total, Math.max(3, Math.ceil((total * 2) / Math.max(1, eligible.length))))
    const found: Found[] = []
    let failed = 0
    try {
      if (!eligible.length) {
        setError('No transcripts are ready. Check the transcription status in Videos.')
        setStage('form')
        return
      }
      if (!agentId && !await confirmLocal()) {
        setStage('form')
        return
      }
      for (const [index, video] of eligible.entries()) {
        if (canceled.current) break
        setProgress({ done: index, total: eligible.length, name: video.originalName, detail: 'Reading the transcript' })
        // The transcript is already saved, so this returns without listening again.
        const window = momentWindow(request, video.duration)
        // A video too short to reach the named part has nothing to search.
        if (window && 'error' in window) continue
        const part = window && 'range' in window ? window.range : { start: 0, end: video.duration }
        const all = await invoke<CaptionCue[]>('folder_transcript', {
          path: joinPath(library.root, video.relPath), duration: video.duration,
        }).catch(() => null)
        const cues = all?.filter(cue => cue.start >= part.start && cue.end <= part.end)
        if (!cues?.length) {
          failed++
          continue
        }
        if (canceled.current) break
        const moments: Moment[] = []
        if (!agentId) {
          const candidates = momentCandidates(cues, part, seconds)
            .filter(candidate => momentWorthy(candidate.text))
          for (let start = 0; start < candidates.length && !canceled.current; start += 4) {
            setProgress({ done: index, total: eligible.length, name: video.originalName, detail: 'Searching on this device' })
            const group = candidates.slice(start, start + 4)
            const match = await invoke<{ index: number | null; confident: boolean }>('select_moment', {
              request: topic, excerpts: group.map(item => item.text), gpu: preferences.aiUseGpu, progress: new Channel<string>(),
            })
            if (match.index !== null && group[match.index]) {
              moments.push({ ...group[match.index], score: match.confident ? 10 : 5 })
            }
          }
          found.push({ uuid: video.uuid, name: video.originalName, moments: pickBest(moments, perVideo) })
          continue
        }
        let videoFailed = false
        for (const slice of windowCues(cues)) {
          if (canceled.current) break
          setProgress({ done: index, total: eligible.length, name: video.originalName, detail: `Asking ${agentMeta(agentId).name}` })
          const prompt = buildAgentPrompt({ cues: slice, request: topic, limit: seconds, count: perVideo })
          let clips: Moment[] | undefined
          for (let attempt = 0; attempt < 2 && !clips; attempt++) {
            const raw = await invoke<string>('run_agent_search', {
              provider: agentId, quality: preferences.aiQuality, model: agentId === 'opencode' ? preferences.aiModel || null : null, prompt, task: 'clips',
            })
            if (canceled.current) break
            try {
              clips = parseAgentClips(raw, slice, seconds, perVideo)
            } catch (caught) {
              if (!(caught instanceof AgentFormatError)) throw caught
              if (attempt) videoFailed = true
            }
          }
          moments.push(...(clips ?? []))
        }
        if (videoFailed && !moments.length) failed++
        found.push({ uuid: video.uuid, name: video.originalName, moments: pickBest(moments, perVideo) })
      }
      if (canceled.current) { setStage('form'); return }
      const chosen = chooseShots(found, total, spread)
      setSkipped(failed)
      setPicks(chosen)
      setChecked(new Set(chosen.map((_, index) => index)))
      setStage('review')
    } catch (caught) {
      const text = agentId ? agentMessage(caught, agentMeta(agentId).name) || message(caught) : message(caught)
      if (!canceled.current) setError(text)
      setStage('form')
    } finally {
      runningRequest.current = false
      setProgress(null)
      onSearchDone()
    }
  }

  const add = async () => {
    const wanted = picks.filter((_, index) => checked.has(index))
    if (!wanted.length || adding) return
    setAdding(true)
    try {
      await onAdd(wanted)
      setStage('form')
      setAdding(false)
      setPicks([])
      onClose()
    } catch (caught) {
      setError(message(caught))
      setAdding(false)
    }
  }

  const toggle = (index: number) => setChecked(current => {
    const next = new Set(current)
    if (!next.delete(index)) next.add(index)
    return next
  })

  useEffect(() => {
    if (!searchRequest || runningRequest.current) return
    if (transcribing) setStage('waiting')
    else void search()
  }, [searchRequest, transcribing])

  useEffect(() => () => { canceled.current = true }, [])

  const running = stage === 'running'
  return <section className="library-dialog finder" aria-label="Folder results">
      <p className="find-status">{eligible.length} of {library.videos.length} videos have searchable transcripts.</p>
      {stage === 'waiting' && <>
        <p className="library-lede">Find Clips will search the folder when transcription finishes. You can keep editing.</p>
        <footer><button className="button outline" onClick={() => { setStage('form'); onSearchDone() }}>Cancel search</button></footer>
      </>}
      {stage === 'form' && <>
        {!agentId && <p className="find-status">Search runs on this device. <button className="link-button" onClick={onOpenAiSettings}>Choose an assistant</button></p>}
        <fieldset className="finder-spread">
          <legend>Choose them</legend>
          <label className={spread === 'best' ? 'library-option selected' : 'library-option'}>
            <input type="radio" name="spread" checked={spread === 'best'} onChange={() => setSpread('best')} />
            <span><strong>Best overall</strong><small>The highest rated clips, wherever they are. One video may supply most of them.</small></span>
          </label>
          <label className={spread === 'even' ? 'library-option selected' : 'library-option'}>
            <input type="radio" name="spread" checked={spread === 'even'} onChange={() => setSpread('even')} />
            <span><strong>Spread across videos</strong><small>One from each video in turn, so every video is represented.</small></span>
          </label>
        </fieldset>
        {agentId && (transcribing || eligible.length > 0) && <p className="library-lede">About {requests} {requests === 1 ? 'request' : 'requests'} to {agentMeta(agentId).name}, one for each stretch of up to 45 minutes of transcript. The transcript text is sent to it; the video files are not.</p>}
        {error && <p className="library-error" role="alert">{error}</p>}
      </>}

      {running && progress && <>
        <div className="library-progress" role="status">
          <strong>Searching</strong>
          <div className="library-bar"><i style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} /></div>
          <span className="mono">{Math.min(progress.done + 1, progress.total)} of {progress.total}</span>
        </div>
        <p className="library-lede"><LoaderCircle size={14} className="spin" /> {progress.name} · {progress.detail}…</p>
        <footer><button type="button" className="button outline" onClick={stop}>Stop</button></footer>
      </>}

      {stage === 'review' && <>
        {picks.length === 0
          ? <p className="library-lede">Nothing in these videos fit that request. Try describing it differently.</p>
          : <p className="library-lede">{picks.length} {picks.length === 1 ? 'clip' : 'clips'} found, best first. Untick any you don’t want. They’ll be waiting as clips when you open each video.</p>}
        {skipped > 0 && <p className="library-error" role="status">{skipped} {skipped === 1 ? 'video' : 'videos'} could not be searched because a transcript or assistant response was unavailable.</p>}
        <ul className="finder-list">
          {picks.map((pick, index) => <li key={`${pick.uuid}-${pick.shot.start}`}>
            <label>
              <input type="checkbox" checked={checked.has(index)} onChange={() => toggle(index)} />
              <span className="finder-meta">
                <strong>{names.get(pick.uuid) ?? pick.name}</strong>
                <span className="mono">{clock(pick.shot.start)}–{clock(pick.shot.end)} · {longDuration(pick.shot.end - pick.shot.start)}{pick.shot.score ? ` · ${pick.shot.score}/10` : ''}</span>
                {pick.shot.reason && <em>{pick.shot.reason}</em>}
                <small>{pick.shot.text.length > 220 ? `${pick.shot.text.slice(0, 220)}…` : pick.shot.text}</small>
              </span>
            </label>
          </li>)}
        </ul>
        {error && <p className="library-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="button outline" disabled={adding} onClick={() => setStage('form')}>Back</button>
          <button type="button" className="button primary" disabled={adding || checked.size === 0} onClick={() => void add()}>
            {adding && <LoaderCircle size={15} className="spin" />} Add {checked.size} {checked.size === 1 ? 'clip' : 'clips'}
          </button>
        </footer>
      </>}
  </section>
}

import { useMemo, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { LoaderCircle, Sparkles } from 'lucide-react'
import type { CaptionCue } from './captions'
import { AGENT_WINDOW_SECONDS, AgentFormatError, agentMessage, agentMeta, buildAgentPrompt, parseAgentClips, pickBest, windowCues } from './agents'
import type { Moment } from './moments'
import { momentLimit, momentRequest } from './moments'
import { readPreferences } from './preferences'
import { MAX_CLIPS } from './clip'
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

export function LibraryFinder({ library, onClose, onAdd, onOpenAiSettings }: {
  library: Library
  onClose: () => void
  onAdd: (picks: Pick[]) => Promise<void>
  onOpenAiSettings: () => void
}) {
  const preferences = useMemo(() => readPreferences(localStorage), [])
  const agentId = preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null
  const eligible = useMemo(() => library.videos.filter(video => video.transcript === 'done'), [library.videos])
  const [request, setRequest] = useState('')
  const [limit, setLimit] = useState(45)
  const [total, setTotal] = useState(10)
  const [spread, setSpread] = useState<Spread>('best')
  const [stage, setStage] = useState<'form' | 'running' | 'review'>('form')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [error, setError] = useState('')
  const [skipped, setSkipped] = useState(0)
  const [adding, setAdding] = useState(false)
  const canceled = useRef(false)

  const requests = estimateRequests(eligible.map(video => video.duration), AGENT_WINDOW_SECONDS)
  const validForm = request.trim().length > 0 && Number.isFinite(limit) && limit >= 1 && limit <= 120 &&
    Number.isInteger(total) && total >= 1 && total <= MAX_CLIPS
  const names = useMemo(() => new Map(library.videos.map(video => [video.uuid, video.originalName])), [library.videos])

  const stop = () => {
    canceled.current = true
    void invoke('cancel_agent_job').catch(() => {})
  }

  const search = async () => {
    if (!agentId || !validForm) return
    canceled.current = false
    setError('')
    setSkipped(0)
    setStage('running')
    const topic = momentRequest(request)
    const seconds = momentLimit(request, limit)
    const perVideo = Math.min(total, Math.max(3, Math.ceil((total * 2) / Math.max(1, eligible.length))))
    const found: Found[] = []
    let failed = 0
    try {
      for (const [index, video] of eligible.entries()) {
        if (canceled.current) break
        setProgress({ done: index, total: eligible.length, name: video.originalName, detail: 'Reading the transcript' })
        // The transcript is already saved, so this returns without listening again.
        const cues = await invoke<CaptionCue[]>('generate_captions', {
          request: { path: joinPath(library.root, video.relPath), range: { start: 0, end: video.duration }, duration: video.duration, allowDownload: false },
          progress: new Channel(),
        })
        if (canceled.current) break
        const moments: Moment[] = []
        let videoFailed = false
        for (const part of windowCues(cues)) {
          if (canceled.current) break
          setProgress({ done: index, total: eligible.length, name: video.originalName, detail: `Asking ${agentMeta(agentId).name}` })
          const prompt = buildAgentPrompt({ cues: part, request: topic, limit: seconds, count: perVideo })
          let clips: Moment[] | undefined
          for (let attempt = 0; attempt < 2 && !clips; attempt++) {
            const raw = await invoke<string>('run_agent_search', {
              provider: agentId, quality: preferences.aiQuality, model: agentId === 'opencode' ? preferences.aiModel || null : null, prompt, task: 'clips',
            })
            if (canceled.current) break
            try {
              clips = parseAgentClips(raw, part, seconds, perVideo)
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
      const text = agentMessage(caught, agentMeta(agentId).name) || message(caught)
      if (!canceled.current) setError(text)
      setStage('form')
    } finally {
      setProgress(null)
    }
  }

  const add = async () => {
    const wanted = picks.filter((_, index) => checked.has(index))
    if (!wanted.length || adding) return
    setAdding(true)
    try {
      await onAdd(wanted)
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

  const running = stage === 'running'
  return <div className="library-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !running && !adding) onClose() }}>
    <div className="library-dialog finder" role="dialog" aria-modal="true" aria-labelledby="finder-title">
      <header>
        <h2 id="finder-title">Find shots across “{library.name}”</h2>
        <span>{eligible.length} of {library.videos.length} videos transcribed</span>
      </header>

      {stage === 'form' && <>
        {!agentId && <div className="library-callout" role="status">
          <p>Shot search needs an AI assistant that you have allowed to read transcripts.</p>
          <button type="button" className="button outline" onClick={onOpenAiSettings}>Open AI settings</button>
        </div>}
        {eligible.length === 0 && <p className="library-lede">None of the videos have a transcript yet. Close this and choose “Transcribe” first.</p>}
        <label className="library-field finder-prompt"><span>What should the shots be?</span>
          <textarea value={request} rows={3} maxLength={400} placeholder="The funniest moments, or: where each guest explains why they started their company"
            onChange={event => setRequest(event.target.value)} /></label>
        <div className="finder-row">
          <label className="library-field"><span>Longest shot (seconds)</span>
            <input type="number" min={1} max={120} value={limit} onChange={event => setLimit(Number(event.target.value))} /></label>
          <label className="library-field"><span>How many shots in total</span>
            <input type="number" min={1} max={MAX_CLIPS} value={total} onChange={event => setTotal(Number(event.target.value))} /></label>
        </div>
        <fieldset className="finder-spread">
          <legend>Choose them</legend>
          <label className={spread === 'best' ? 'library-option selected' : 'library-option'}>
            <input type="radio" name="spread" checked={spread === 'best'} onChange={() => setSpread('best')} />
            <span><strong>Best overall</strong><small>The highest rated shots, wherever they are. One video may supply most of them.</small></span>
          </label>
          <label className={spread === 'even' ? 'library-option selected' : 'library-option'}>
            <input type="radio" name="spread" checked={spread === 'even'} onChange={() => setSpread('even')} />
            <span><strong>Spread across videos</strong><small>One from each video in turn, so every video is represented.</small></span>
          </label>
        </fieldset>
        {agentId && eligible.length > 0 && <p className="library-lede">About {requests} {requests === 1 ? 'request' : 'requests'} to {agentMeta(agentId).name}, one for each stretch of up to 45 minutes of transcript. The transcript text is sent to it; the video files are not.</p>}
        {error && <p className="library-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="button outline" onClick={onClose}>Cancel</button>
          <button type="button" className="button primary" disabled={!agentId || !validForm || eligible.length === 0} onClick={() => void search()}>
            <Sparkles size={15} /> Find shots
          </button>
        </footer>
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
          : <p className="library-lede">{picks.length} {picks.length === 1 ? 'shot' : 'shots'} found, best first. Untick any you don’t want. They’ll be waiting as clips when you open each video.</p>}
        {skipped > 0 && <p className="library-error" role="status">{skipped} {skipped === 1 ? 'video' : 'videos'} could not be searched because the assistant’s answer was unreadable.</p>}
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
            {adding && <LoaderCircle size={15} className="spin" />} Add {checked.size} {checked.size === 1 ? 'shot' : 'shots'}
          </button>
        </footer>
      </>}
    </div>
  </div>
}

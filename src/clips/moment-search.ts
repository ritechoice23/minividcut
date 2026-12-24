/**
 * Find Clips: transcribes the parts of the video that have no transcript yet and asks the
 * on-device model, or an assistant the user chose, for the moments that fit the request.
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { agentChoice } from '../agent-choice'
import { AGENT_CANCELED, AGENT_CHUNK_SECONDS, AGENT_SIGNED_OUT, AgentFormatError, agentMessage, agentMeta, buildAgentPrompt, parseAgentClips, pickBest, windowCues } from '../agents'
import type { CaptionProgress } from '../CaptionEditor'
import { offsetCaption } from '../captions'
import type { CaptionCue, CaptionTrack } from '../captions'
import { MAX_CLIPS, rangesOverlap, stamp } from '../clip'
import type { Clip, Range } from '../clip'
import { missingTranscriptRanges, MOMENT_BATCH_SECONDS, momentCandidates, momentLimit, momentRequest, momentWindow, momentWorthy } from '../moments'
import type { Moment, MomentSearchStatus } from '../moments'
import type { AgentId, Preferences } from '../preferences'
import type { SpeechQueue } from './speech-queue'

export type MomentPick = { index: number | null; confident: boolean; strength: number }

/** What a search has heard and decided for the current video, reused by the next search. */
export type MomentCache = {
  revision: number
  batches: { range: Range; cues: CaptionCue[] }[]
  matches: Map<string, MomentPick>
}

export type MomentJob = { canceled: boolean; transcribing: boolean; agent: boolean; stop: () => void }

type Setter<T> = Dispatch<SetStateAction<T>>

export type MomentSearchContext = {
  source: { path: string; duration: number } | null
  /** Bumped whenever another video opens, so a search for the old one stops. */
  sourceRequest: MutableRefObject<number>
  importLock: MutableRefObject<boolean>
  momentJob: MutableRefObject<MomentJob | null>
  momentCache: MutableRefObject<MomentCache>
  preferences: Preferences
  clips: Clip[]
  draftCaptions: Record<string, CaptionTrack | undefined>
  sections: Range[]
  withSpeech: SpeechQueue['run']
  confirmSpeechDownload: (hasTranscript: boolean) => Promise<boolean>
  confirmTitleDownload: (automatic: boolean, hasTranscript?: boolean, searching?: boolean) => Promise<boolean>
  refreshCaptionModel: () => Promise<unknown>
  setAgentIssue: Setter<AgentId | null>
  setMomentQuery: Setter<string>
  setMomentStatus: Setter<MomentSearchStatus>
  setMomentRunning: Setter<boolean>
  setMomentProgress: Setter<number | null>
  setMomentStopping: Setter<boolean>
  setMoments: Setter<Moment[]>
  setMomentPicks: Setter<Set<string>>
  setTranscriptRevision: Setter<number>
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function searchMoments(ctx: MomentSearchContext, request: string, maximum: number, maxResults: number) {
  const {
    source, sourceRequest, importLock, momentJob, momentCache, preferences, clips, draftCaptions, sections, withSpeech,
    confirmSpeechDownload, confirmTitleDownload, refreshCaptionModel, setAgentIssue, setMomentQuery, setMomentStatus,
    setMomentRunning, setMomentProgress, setMomentStopping, setMoments, setMomentPicks, setTranscriptRevision,
  } = ctx
  if (!source || momentJob.current || importLock.current) return
  const limit = momentLimit(request, maximum)
  // "from 5 hours", "between 20 and 40 minutes": only that part of the video is searched.
  const timeWindow = momentWindow(request, source.duration)
  const topic = momentRequest(timeWindow?.rest ?? request)
  const searchRange: Range = timeWindow && 'range' in timeWindow ? timeWindow.range : { start: 0, end: source.duration }
  const searchSpan = searchRange.end - searchRange.start
  const fraction = (time: number) => Math.min(1, Math.max(0, (time - searchRange.start) / searchSpan))
  // An assistant is used only after the user agreed to send it transcript text.
  const agentId = preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null
  const agentName = agentId ? agentMeta(agentId).name : ''
  setAgentIssue(null)
  setMomentQuery(request)
  if (timeWindow && 'error' in timeWindow) {
    setMomentStatus(timeWindow.error)
    return
  }
  if (!Number.isFinite(limit) || limit < 0.05 || limit > 120 ||
    !Number.isInteger(maxResults) || maxResults < 1 || maxResults > MAX_CLIPS) {
    setMomentStatus('Choose a valid clip length and number of suggestions.')
    return
  }
  const revision = sourceRequest.current
  let stopNow = () => {}
  const stopped = new Promise<void>(resolve => { stopNow = resolve })
  const job = { canceled: false, transcribing: false, agent: false, stop: stopNow }
  momentJob.current = job
  setMomentRunning(true)
  setMomentProgress(null)
  setMomentStatus(timeWindow ? `Getting ready to search ${stamp(searchRange.start)}–${stamp(searchRange.end)}…` : 'Getting ready to find clips…')
  // Load the on-device model while the video is being transcribed, so the first picks don't wait for it.
  if (!agentId) void invoke('prepare_language_model', { gpu: preferences.aiUseGpu, progress: new Channel<string>() }).catch(() => {})
  const current = () => sourceRequest.current === revision
  const active = () => current() && !job.canceled
  const videoRange = searchRange
  if (momentCache.current.revision !== revision) {
    momentCache.current = { revision, batches: [], matches: new Map() }
  }
  const { matches } = momentCache.current
  // Read each time: replacing words or undoing that during a search puts new batches in place.
  const cache = () => momentCache.current.batches
  const known: MomentCache['batches'] = []
  const addKnown = (range: Range, track?: CaptionTrack) => {
    if (!track?.cues.some(cue => cue.text.trim())) return
    // Edited captions can cover only part of a clip. Scan the rest for speech.
    for (const cue of track.cues) {
      if (cue.text.trim() && cue.start >= range.start && cue.end <= range.end) {
        known.push({ range: cue, cues: [cue] })
      }
    }
  }
  for (const clip of clips) addKnown(clip, clip.captions)
  addKnown(videoRange, draftCaptions.range)
  for (const section of sections) addKnown(section, draftCaptions[`section-${section.start}-${section.end}`])
  // The whole range is searched before the list is final, so the best picks
  // can come from anywhere in it, not just from the first minutes. Confident
  // picks (the model chose the same excerpt both ways) rank above likely ones,
  // and a stronger pick above a weaker one, so a search never comes back
  // empty-handed just because the small model hesitated.
  const found: Moment[] = []
  const pool: { moment: Moment; confident: boolean; strength: number }[] = []
  const better = (a: { confident: boolean; strength: number }, b: { confident: boolean; strength: number }) =>
    a.confident !== b.confident ? a.confident : a.strength > b.strength
  const leftovers: Moment[] = []
  const askGroup = async (group: Moment[]) => {
    const excerpts = group.map(item => item.text)
    const key = JSON.stringify([topic, excerpts])
    let match = matches.get(key)
    if (match === undefined) {
      const progress = new Channel<string>()
      progress.onmessage = () => { if (active()) setMomentStatus('Preparing Find Clips for first use…') }
      match = await invoke<MomentPick>('select_moment', { request: topic, excerpts, gpu: preferences.aiUseGpu, progress })
      if (matches.size >= 500) matches.clear()
      matches.set(key, match)
    }
    const picked = match.index === null ? undefined : group[match.index]
    leftovers.push(...group.filter(item => item !== picked))
    if (active() && picked) {
      // Stretched candidates can span a batch boundary, so a pick that repeats
      // footage already suggested replaces it only if it is the stronger one.
      const entry = { moment: picked, confident: match.confident, strength: match.strength ?? 0 }
      const clash = pool.filter(item => rangesOverlap(item.moment, picked))
      if (!clash.length || clash.every(item => better(entry, item))) {
        for (const item of clash) pool.splice(pool.indexOf(item), 1)
        pool.push(entry)
        publish()
      }
    }
  }
  // With an installed assistant, the video is transcribed in chunks and each
  // finished chunk is handed to the assistant in the background while the next
  // one is still being transcribed. Picks merge into the list as they arrive.
  let agentError: unknown = null
  let thinking = false
  let pending: CaptionCue[] = []
  let chunkStart = 0
  let fresh = false
  let chain: Promise<void> = Promise.resolve()
  const picked: Moment[] = []
  const agentStatus = (phase: string) => ({ phase, target: maxResults, detail: thinking ? 'picking the best' : undefined })
  const askChunk = async (id: AgentId, cues: CaptionCue[]) => {
    if (!active() || agentError !== null) return
    thinking = true
    job.agent = true
    try {
      for (const part of windowCues(cues)) {
        if (!active()) return
        const prompt = buildAgentPrompt({ cues: part, request: topic, limit, count: maxResults })
        let clips: Moment[] | undefined
        // An assistant that answers in the wrong shape gets one more try.
        for (let attempt = 0; attempt < 2 && !clips; attempt++) {
          const raw = await invoke<string>('run_agent_search', {
            provider: id, ...agentChoice(preferences, id), prompt, task: 'clips',
          })
          if (!active()) return
          try {
            clips = parseAgentClips(raw, part, limit, maxResults)
          } catch (error) {
            if (!(error instanceof AgentFormatError) || attempt) throw error
          }
        }
        picked.push(...(clips ?? []))
      }
      if (!active()) return
      found.length = 0
      found.push(...pickBest(picked, maxResults))
      publish()
    } catch (error) {
      agentError ??= error
    } finally {
      thinking = false
      job.agent = false
    }
  }
  // Calls take turns, so the assistant works on one chunk at a time.
  const dispatchChunk = (id: AgentId, until: number) => {
    const cues = pending
    // Keep the last minute so a thought on the boundary is seen whole next time.
    pending = pending.filter(cue => cue.start >= until - 60)
    chunkStart = until
    fresh = false
    chain = chain.then(() => askChunk(id, cues))
  }
  const reportAgentError = (error: unknown) => {
    const text = typeof error === 'string' ? error : ''
    if (text === AGENT_CANCELED) return
    if (text === AGENT_SIGNED_OUT && agentId) {
      setAgentIssue(agentId)
      setMomentStatus(`${agentName} needs you to sign in again.`)
    } else {
      // The sign-in may be what broke, so offer to reconnect right here.
      if (agentId) setAgentIssue(agentId)
      setMomentStatus(`${agentName} couldn’t finish. ${agentMessage(error, agentName)} Try again, reconnect it below, or switch to This device in Settings.`)
    }
  }
  const publish = () => {
    const shown = agentId ? found.slice(0, maxResults)
      : [...pool].sort((a, b) => better(a, b) ? -1 : better(b, a) ? 1 : a.moment.start - b.moment.start).slice(0, maxResults).map(item => item.moment)
    setMoments(shown)
    setMomentPicks(new Set(shown.map(item => `${item.start}:${item.end}`)))
  }
  try {
    if (!active()) return
    const missing = missingTranscriptRanges(videoRange, [...known, ...cache()].map(batch => batch.range))
    if (agentId ? !await confirmSpeechDownload(!missing.length) : !await confirmTitleDownload(false, !missing.length, true)) return
    if (!active()) return
    setMoments([])
    setMomentPicks(new Set())
    // Each stretch of speech costs an audio extraction and a speech-model run, so
    // it is heard in blocks of several batches instead of one batch at a time.
    const LISTEN_SECONDS = MOMENT_BATCH_SECONDS * 6
    const blockOf = (time: number) => searchRange.start + Math.floor((time - searchRange.start) / LISTEN_SECONDS) * LISTEN_SECONDS
    const heard = new Map<number, Promise<void>>()
    let focus = searchRange.start
    let listening = 0
    const listenTo = (blockStart: number) => {
      const done = heard.get(blockStart)
      if (done) return done
      const block = { start: blockStart, end: Math.min(blockStart + LISTEN_SECONDS, searchRange.end) }
      const gaps = missing.filter(gap => rangesOverlap(gap, block)).map(gap => ({
        start: Math.max(gap.start, block.start), end: Math.min(gap.end, block.end),
      })).filter(gap => gap.end - gap.start >= 0.05)
      const turn = (async () => {
        for (const gap of gaps) {
          if (!active()) return
          listening++
          job.transcribing = true
          const listeningStatus = () => agentId ? agentStatus(`Listening ${stamp(gap.start)}–${stamp(gap.end)}`) : 'Listening for moments in this part of the video…'
          if (blockStart === focus) setMomentStatus(listeningStatus())
          try {
            const progress = new Channel<CaptionProgress>()
            progress.onmessage = update => {
              if (!active() || blockStart !== focus) return
              if (update.stage === 'downloading') setMomentStatus(`Downloading speech tools · ${Math.round(update.fraction * 100)}%`)
              else if (update.stage === 'transcribing') {
                setMomentStatus(listeningStatus())
                setMomentProgress(previous => Math.max(previous ?? 0, fraction(gap.start + (gap.end - gap.start) * update.fraction * (agentId ? 1 : 0.8))))
              }
            }
            const result = await Promise.race([
              withSpeech('moments', () => active()
                ? invoke<CaptionCue[]>('generate_captions', {
                  request: { path: source.path, range: gap, duration: source.duration, allowDownload: true }, progress,
                })
                : Promise.resolve([] as CaptionCue[])),
              stopped.then(() => [] as CaptionCue[]),
            ])
            if (!active()) return
            cache().push({ range: gap, cues: result.map(cue => offsetCaption(cue, gap.start)) })
            setTranscriptRevision(revision => revision + 1)
          } finally {
            job.transcribing = --listening > 0
          }
        }
      })()
      heard.set(blockStart, turn)
      return turn
    }
    chunkStart = searchRange.start
    for (let start = searchRange.start; start < searchRange.end && active() && agentError === null; start += MOMENT_BATCH_SECONDS) {
      const batch = { start, end: Math.min(start + MOMENT_BATCH_SECONDS, searchRange.end) }
      const status = () => agentId
        ? agentStatus(`Reading ${stamp(batch.start)}–${stamp(batch.end)} of ${stamp(searchRange.end)}`)
        : { phase: `Searching ${stamp(batch.start)}–${stamp(batch.end)} of ${stamp(searchRange.end)}`, target: maxResults }
      setMomentStatus(status())
      setMomentProgress(fraction(start))
      const cues = known.filter(item => item.range.start >= batch.start && item.range.start < batch.end).flatMap(item => item.cues)
      const includeGenerated = (generated: CaptionCue[]) => {
        const existing = cues.slice()
        cues.push(...generated.filter(cue => !existing.some(saved => rangesOverlap(saved, cue))))
      }
      // Speech is heard a block at a time, and the next block is heard while the
      // model is still choosing from this one, so neither waits for the other.
      focus = blockOf(start)
      await listenTo(focus)
      if (!active()) break
      if (!agentId && blockOf(start) + LISTEN_SECONDS < searchRange.end) void listenTo(blockOf(start) + LISTEN_SECONDS).catch(() => {})
      for (const cached of cache()) {
        if (rangesOverlap(cached.range, batch)) includeGenerated(cached.cues.filter(cue => cue.start >= batch.start && cue.start < batch.end))
      }
      if (!active()) break
      setMomentStatus(status())
      const unique = [...new Map(cues.map(cue => [`${cue.start}:${cue.end}`, cue])).values()].sort((a, b) => a.start - b.start)
      if (agentId) {
        if (unique.length) { pending.push(...unique); fresh = true }
        if (fresh && (batch.end - chunkStart >= AGENT_CHUNK_SECONDS || batch.end >= searchRange.end)) dispatchChunk(agentId, batch.end)
        continue
      }
      const candidates = momentCandidates(unique, { ...batch, end: Math.min(searchRange.end, batch.end + limit) }, limit)
        .filter(candidate => momentWorthy(candidate.text))
      for (let index = 0; index < candidates.length && active(); index += 4) {
        const group = candidates.slice(index, index + 4)
        await askGroup(group)
        if (active()) {
          setMomentStatus(status())
          setMomentProgress(fraction(batch.start + (batch.end - batch.start) * (0.8 + 0.2 * Math.min(1, (index + 4) / candidates.length))))
        }
      }
    }
    if (agentId) {
      if (fresh && active() && agentError === null) dispatchChunk(agentId, searchRange.end)
      setMomentProgress(1)
      setMomentStatus(agentStatus('Finishing'))
      await chain
    }
    // The model picks one excerpt per group of four, so a short video can
    // run out of groups before reaching the requested count. Ask again about
    // the candidates it passed over until the count is met or none are left.
    for (let pass = 0; pass < 3 && !agentId && active() && pool.length < maxResults; pass++) {
      const remaining = leftovers.filter(item => !pool.some(chosen => rangesOverlap(chosen.moment, item)))
      leftovers.length = 0
      if (remaining.length < 2) break
      setMomentStatus({ phase: 'Looking for more', target: maxResults })
      for (let index = 0; index < remaining.length && active() && pool.length < maxResults; index += 4) {
        await askGroup(remaining.slice(index, index + 4))
      }
    }
    const total = Math.min(maxResults, agentId ? found.length : pool.length)
    if (agentError !== null) { if (active()) reportAgentError(agentError) }
    else if (active()) setMomentStatus(total ? `Review ${total} suggested ${total === 1 ? 'moment' : 'moments'}.` : 'No matching moments found. Try another quick search or a shorter description.')
  } catch (error) {
    if (active()) setMomentStatus(message(error) === 'This video has no audio track to caption.'
      ? 'This video has no audio to search.' : 'Find Clips couldn’t finish. You can retry or review the suggestions already found.')
  } finally {
    if (current() && job.canceled) setMomentStatus('Search stopped. Suggestions found so far are kept.')
    momentJob.current = null
    setMomentRunning(false)
    setMomentStopping(false)
    setMomentProgress(null)
    if (current()) void refreshCaptionModel().catch(() => {})
  }
}

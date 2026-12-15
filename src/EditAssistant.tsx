import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Sparkles, Wand2, Scissors, Film, ArrowLeftRight, Mic } from 'lucide-react'
import { AGENT_CANCELED, AGENT_CHUNK_SECONDS, AGENT_SIGNED_OUT, AgentFormatError, agentMessage, agentMeta, AGENTS, windowCues } from './agents.ts'
import {
  applyChanges, buildEditPrompt, changeSeconds, mergePlans, parseEditPlan, planToChanges, tightenChange,
  type Change, type EditFocus, type EditPlan,
} from './edit-ai.ts'
import { editDuration, EFFECTS, findItem, isClip, TRANSITIONS, type EditDocument, type EffectKind, type TransitionKind } from './edit-doc.ts'
import type { AgentId, Preferences } from './preferences'

/** At most this many stretches of ten minutes are read, so a very long talk cannot run for ever. */
const MAX_WINDOWS = 8
const SETUP = '__setup'

type Line = { who: 'me' | 'ai'; text: string }

const clock = (seconds: number) => {
  const whole = Math.round(Math.abs(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function EditAssistant({ doc, selected, preferences, transcribing, onPreferences, onOpenAiSettings, onTranscribe, onReplace, onEffect, onTransition }: {
  doc: EditDocument
  selected: string | null
  preferences: Preferences
  /** 0 to 1 while the video is being transcribed, otherwise null. */
  transcribing: number | null
  onPreferences: (preferences: Preferences) => void
  onOpenAiSettings: () => void
  onTranscribe: () => void
  onReplace: (doc: EditDocument) => void
  onEffect: (kind: EffectKind) => void
  onTransition: (kind: TransitionKind) => void
}) {
  const [log, setLog] = useState<Line[]>([{ who: 'ai', text: 'I can tighten pauses, remove retakes and find your strongest opening line. You decide which changes to keep.' }])
  const [pending, setPending] = useState<Change[] | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [running, setRunning] = useState<EditFocus | null>(null)
  const [library, setLibrary] = useState<'effects' | 'transitions'>('effects')
  const canceled = useRef(false)
  const chatEnd = useRef<HTMLDivElement>(null)

  // New messages and suggestions stay in view.
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'end' }) }, [log, pending, running, transcribing])

  const provider = preferences.aiProvider
  const agentId: AgentId | null = provider !== 'local' && preferences.aiConsent[provider] ? provider : null
  const agentName = agentId ? agentMeta(agentId).name : ''
  const say = (who: Line['who'], text: string) => setLog(lines => [...lines.slice(-40), { who, text }])
  const show = (changes: Change[]) => { setPending(changes); setChecked(new Set(changes.map(change => change.id))) }
  const hasWords = doc.transcript.some(cue => cue.text.trim())
  const selectedItem = findItem(doc, selected)
  const selectedClip = selectedItem && isClip(selectedItem) ? selectedItem : null

  const chooseProvider = (value: string) => {
    if (value === SETUP) { onOpenAiSettings(); return }
    onPreferences({ ...preferences, aiProvider: value as Preferences['aiProvider'] })
  }

  const tighten = () => {
    say('me', 'Tighten pauses and filler words')
    if (!hasWords) { say('ai', 'I need the words first. Transcribe the video, then try again.'); return }
    const change = tightenChange(doc)
    if (!change) { say('ai', 'Nothing to tighten. There are no long pauses or filler words.'); return }
    say('ai', `Found ${change.detail}. Review it below.`)
    show([change])
  }

  const ask = async (focus: EditFocus) => {
    say('me', focus === 'cleanup' ? 'Remove retakes and mistakes' : 'Find the best opening line')
    if (!hasWords) { say('ai', 'I need the words first. Transcribe the video, then try again.'); return }
    if (!agentId) {
      say('ai', 'This needs Claude Code, Codex or OpenCode. Pick one above, or in Settings, AI. Tightening works without one.')
      return
    }
    canceled.current = false
    setRunning(focus)
    setPending(null)
    try {
      const windows = windowCues(doc.transcript, AGENT_CHUNK_SECONDS).slice(0, MAX_WINDOWS)
      const plans: EditPlan[] = []
      for (const part of windows) {
        if (canceled.current) return
        const prompt = buildEditPrompt({ cues: part, focus })
        let plan: EditPlan | undefined
        // An assistant that answers in the wrong shape gets one more try.
        for (let attempt = 0; attempt < 2 && !plan; attempt++) {
          const raw = await invoke<string>('run_agent_search', {
            provider: agentId, quality: preferences.aiQuality, model: agentId === 'opencode' ? preferences.aiModel || null : null, prompt, task: 'edit',
          })
          if (canceled.current) return
          try { plan = parseEditPlan(raw, part, focus) } catch (error) {
            if (!(error instanceof AgentFormatError) || attempt) throw error
          }
        }
        if (plan) plans.push(plan)
      }
      const changes = planToChanges(mergePlans(plans))
      if (!changes.length) {
        say('ai', focus === 'cleanup' ? `${agentName} found nothing worth cutting.` : `${agentName} didn’t find an opening line that beats yours.`)
        return
      }
      say('ai', `${agentName} suggests ${changes.length} change${changes.length === 1 ? '' : 's'}.${plans.length < windowCues(doc.transcript, AGENT_CHUNK_SECONDS).length ? ' It only read the first 80 minutes.' : ''}`)
      show(changes)
    } catch (error) {
      const text = typeof error === 'string' ? error : ''
      if (text === AGENT_CANCELED || canceled.current) { say('ai', 'Stopped.'); return }
      say('ai', text === AGENT_SIGNED_OUT ? `Sign in to ${agentName} again in Settings, AI.` : `${agentName} couldn’t finish. ${agentMessage(error, agentName)}`)
    } finally {
      setRunning(null)
    }
  }

  const stop = () => { canceled.current = true; void invoke('cancel_agent_job').catch(() => {}) }

  const apply = () => {
    if (!pending) return
    const chosen = pending.filter(change => checked.has(change.id))
    if (!chosen.length) return
    const before = editDuration(doc)
    const next = applyChanges(doc, chosen)
    onReplace(next)
    const delta = editDuration(next) - before
    say('ai', delta < 0 ? `Done. The video is ${clock(delta)} shorter. Undo brings it back.` : delta > 0 ? `Done. The video is ${clock(delta)} longer. Undo brings it back.` : 'Done.')
    setPending(null)
  }

  return <aside className="edit-assistant" aria-label="AI">
    <header className="edit-panel-head">
      <b><Sparkles size={14} aria-hidden="true" /> AI</b>
      <select className="edit-provider" aria-label="AI assistant" value={provider} onChange={event => chooseProvider(event.target.value)}
        title="The same choice as Settings, AI">
        <option value="local">On-device model</option>
        {AGENTS.filter(agent => preferences.aiConsent[agent.id]).map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        <option value={SETUP}>Set up an assistant…</option>
      </select>
    </header>

    <div className="edit-chat" role="log" aria-live="polite">
      {log.map((line, index) => <p key={index} className={`edit-line ${line.who}`}>{line.text}</p>)}
      {!hasWords && <div className="edit-note">
        <Mic size={14} aria-hidden="true" />
        <span>{transcribing === null ? 'The AI reads the words, so this video needs a transcript first.' : `Transcribing… ${Math.round(transcribing * 100)}%`}</span>
        {transcribing === null && <button type="button" className="button primary small" onClick={onTranscribe}>Transcribe</button>}
      </div>}
      {pending && <div className="edit-changes">
        <ul>
          {pending.map(change => <li key={change.id}>
            <label>
              <input type="checkbox" className="check" checked={checked.has(change.id)}
                onChange={() => setChecked(current => { const next = new Set(current); if (next.has(change.id)) next.delete(change.id); else next.add(change.id); return next })} />
              <span><b>{change.label}</b>
                <small>{change.kind === 'hook' ? `Adds ${changeSeconds(change).toFixed(1)} s at the start. ` : `Removes ${changeSeconds(change).toFixed(1)} s. `}{change.detail}</small></span>
            </label>
          </li>)}
        </ul>
        <div className="edit-actions">
          <button type="button" className="button primary small" disabled={!checked.size} onClick={apply}>Apply {checked.size}</button>
          <button type="button" className="button ghost small" onClick={() => setPending(null)}>Dismiss</button>
        </div>
      </div>}
      {running && <div className="edit-note"><Sparkles size={14} aria-hidden="true" /><span>{agentName} is working…</span>
        <button type="button" className="button outline small" onClick={stop}>Stop</button></div>}
      <div ref={chatEnd} />
    </div>

    <div className="edit-quick">
      <button type="button" className="button outline small" disabled={running !== null} onClick={tighten}><Scissors size={13} aria-hidden="true" /> Tighten</button>
      <button type="button" className="button outline small" disabled={running !== null} onClick={() => void ask('cleanup')}><Wand2 size={13} aria-hidden="true" /> Remove retakes</button>
      <button type="button" className="button outline small" disabled={running !== null} onClick={() => void ask('hook')}><Film size={13} aria-hidden="true" /> Best opening line</button>
    </div>

    <div className="edit-library">
      <div className="edit-tabs" role="tablist" aria-label="Effects and transitions">
        <button type="button" role="tab" aria-selected={library === 'effects'} onClick={() => setLibrary('effects')}>Effects</button>
        <button type="button" role="tab" aria-selected={library === 'transitions'} onClick={() => setLibrary('transitions')}>Transitions</button>
      </div>
      <div className="edit-grid">
        {library === 'effects'
          ? EFFECTS.map(effect => <button key={effect.kind} type="button" className="edit-tile" title={effect.hint}
            aria-pressed={Boolean(selectedClip?.effects.includes(effect.kind))} disabled={!selectedClip} onClick={() => onEffect(effect.kind)}>
            <Sparkles size={15} aria-hidden="true" />{effect.label}</button>)
          : TRANSITIONS.map(transition => <button key={transition.kind} type="button" className="edit-tile"
            aria-pressed={selectedClip?.transition?.kind === transition.kind} disabled={!selectedClip || selectedClip.start <= 0} onClick={() => onTransition(transition.kind)}>
            <ArrowLeftRight size={15} aria-hidden="true" />{transition.label}</button>)}
      </div>
      <p className="edit-hint">{!selectedClip ? 'Select a clip on the timeline to use these.'
        : library === 'transitions' && selectedClip.start <= 0 ? 'The first clip has nothing before it to blend from.'
          : library === 'transitions' ? 'A transition joins this clip to the one before it.' : 'Effects apply to the whole clip.'}</p>
    </div>
  </aside>
}

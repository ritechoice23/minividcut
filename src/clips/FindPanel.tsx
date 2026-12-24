/** The Find Clips panel: describe the clips to find with AI, or split the range by time. */
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { BookOpen, Check, Flame, Heart, Laugh, Lightbulb, ListChecks, LoaderCircle, Play, Quote, Rocket, Sparkles, Split, Sun, Zap } from 'lucide-react'
import { Choice } from '../ui/controls'
import { AgentSetup } from '../AgentSetup'
import { agentMeta } from '../agents'
import { clipDuration, MAX_CLIPS, stamp } from '../clip'
import type { Clip } from '../clip'
import { DEFAULT_MOMENT_QUERY, MOMENT_PRESETS } from '../moments'
import type { Moment } from '../moments'
import type { AgentId, Preferences } from '../preferences'
import { momentKey } from './find-store'

const PRESET_ICONS: Record<string, ReactNode> = {
  takeaways: <Lightbulb size={14} />, trending: <Flame size={14} />, motivational: <Rocket size={14} />,
  inspiring: <Sun size={14} />, funny: <Laugh size={14} />, story: <BookOpen size={14} />, tips: <ListChecks size={14} />,
  facts: <Zap size={14} />, emotional: <Heart size={14} />, quotes: <Quote size={14} />,
}

/** A suggestion and the clip made from it share this key. */
export { momentKey }

export type FindTab = 'find' | 'time'

export type FindPanelProps = {
  open: boolean
  onClose: () => void
  askInput: RefObject<HTMLTextAreaElement | null>
  tab: FindTab
  onTab: (tab: FindTab) => void
  /** A folder project with more than one video can search all of them. */
  folder: { multiple: boolean; count: number; whole: boolean; searching: boolean; onWhole: (whole: boolean) => void; results: (element: HTMLDivElement | null) => void }
  canAsk: boolean
  loading: boolean
  query: string
  onSearch: (request: string) => void
  agentIssue: AgentId | null
  preferences: Preferences
  onPreferences: (next: Preferences) => void
  onAgentFixed: () => void
  onOpenAiSettings: () => void
  length: number
  onLength: (seconds: number) => void
  count: number
  onCount: (count: number) => void
  running: boolean
  stopping: boolean
  progress: number | null
  message: string
  onStop: () => void
  moments: Moment[]
  clips: Clip[]
  picks: Set<string>
  onTogglePick: (key: string) => void
  aspect: number
  pictures: Record<number, string>
  canPreview: boolean
  onPreview: (moment: Moment) => void
  pickedCount: number
  onClearMoments: () => void
  addDisabled: boolean
  onAddPicked: () => void
  split: { mode: 'mark' | 'add'; onMode: (mode: 'mark' | 'add') => void; detail: string; disabled: boolean; atPlayhead: () => void; every: (seconds: number) => void }
}

export function FindPanel(props: FindPanelProps) {
  const { askInput, folder, split } = props
  // Quick searches live in a menu opened from the search box (or by typing /).
  const [presetMenu, setPresetMenu] = useState(false)
  const [presetFilter, setPresetFilter] = useState('')
  const presetMatches = useMemo(() => MOMENT_PRESETS.filter(preset =>
    !presetFilter || `${preset.label} ${preset.request}`.toLowerCase().includes(presetFilter)), [presetFilter])
  const choosePreset = (preset: (typeof MOMENT_PRESETS)[number]) => {
    const input = askInput.current
    if (input) {
      input.value = preset.request
      input.focus()
      input.setSelectionRange(preset.request.length, preset.request.length)
    }
    setPresetMenu(false)
    setPresetFilter('')
  }
  useEffect(() => {
    if (!presetMenu) return
    const close = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.('.find-ask-wrap')) setPresetMenu(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [presetMenu])
  const searchFolder = folder.multiple && folder.whole
  const search = () => {
    const text = askInput.current?.value.trim() ?? ''
    if (text.startsWith('/') && presetMatches[0]) { choosePreset(presetMatches[0]); return }
    setPresetMenu(false)
    props.onSearch(text.replace(/^\/.*$/, '') || DEFAULT_MOMENT_QUERY)
  }
  const resting = !searchFolder && !props.running && !props.moments.length

  return <section hidden={!props.open} className="find-panel" id="find-panel" aria-label="Find clips" onKeyDown={event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    if (presetMenu) { setPresetMenu(false); return }
    props.onClose()
  }}>
    <header className="sheet-head"><div><h2 className="display-title">Find Clips</h2></div></header>
    <div className="seg wide find-tabs" role="tablist" aria-label="Find Clips mode">
      <button type="button" role="tab" aria-selected={props.tab === 'find'} aria-pressed={props.tab === 'find'} onClick={() => props.onTab('find')}><Sparkles size={13} /> With AI</button>
      <button type="button" role="tab" aria-selected={props.tab === 'time'} aria-pressed={props.tab === 'time'} onClick={() => props.onTab('time')}><Split size={13} /> By time</button>
    </div>
    {props.tab === 'find' && <>
      {folder.multiple && <Choice label="Search" value={folder.whole ? 'folder' : 'current'} disabled={folder.searching || props.running}
        options={[{ value: 'folder', label: `All ${folder.count} videos` }, { value: 'current', label: 'Current video' }]}
        onChange={value => folder.onWhole(value === 'folder')} />}
      <div className="find-ask-wrap">
        <form className="find-ask" role="search" onSubmit={event => { event.preventDefault(); search() }}>
          <button type="button" className="find-menu-button" aria-label="Quick searches" aria-haspopup="menu" aria-expanded={presetMenu}
            title="Quick searches (or type / in the box)" onClick={() => { setPresetFilter(''); setPresetMenu(open => !open) }}>
            {props.running ? <LoaderCircle size={15} className="spin" aria-label="Finding clips" /> : <Sparkles size={15} />}
          </button>
          <textarea ref={askInput} name="prompt" rows={3} maxLength={240} aria-label="Describe the clips to find"
            autoComplete="off" defaultValue={props.query} disabled={folder.searching || !props.canAsk || props.loading} placeholder="What should the clips or shorts be about? For example: the funniest moments between 20 and 40 minutes"
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!props.running && !props.loading && !folder.searching) search()
            }}
            onChange={event => {
              const text = event.target.value
              if (text.startsWith('/')) { setPresetMenu(true); setPresetFilter(text.slice(1).trim().toLowerCase()) }
              else setPresetFilter('')
            }} />
        </form>
        {presetMenu && <div className="find-menu" role="menu" aria-label="Quick searches">
          {presetMatches.length ? presetMatches.map(preset => <button key={preset.id} type="button" role="menuitem" disabled={props.running || props.loading}
            title={preset.request} onClick={() => choosePreset(preset)}>
            {PRESET_ICONS[preset.id]}<span>{preset.label}</span>
          </button>) : <p className="find-menu-empty">No quick search matches. Press Enter to search for “{presetFilter}” instead.</p>}
        </div>}
      </div>
      {props.agentIssue && !props.running && <div className="agent-fix">
        <AgentSetup only={props.agentIssue} preferences={props.preferences} onPreferences={props.onPreferences} onDone={props.onAgentFixed} />
      </div>}
      {resting && <div className="find-ideas" role="group" aria-label="Ideas">
        {MOMENT_PRESETS.map(preset => <button key={preset.id} type="button" title={preset.request} disabled={props.loading || !props.canAsk}
          onClick={() => choosePreset(preset)}>{PRESET_ICONS[preset.id]}{preset.label}</button>)}
      </div>}
      <div className="find-options">
        <div className="find-row">
          <span>Up to</span>
          <div className="seg" role="group" aria-label="Maximum clip length">
            {[15, 30, 60].map(seconds => <button key={seconds} type="button" aria-pressed={props.length === seconds} onClick={() => props.onLength(seconds)}>{seconds}s</button>)}
            <label className="seg-custom"><input type="number" min={1} max={120} aria-label="Custom maximum seconds" value={props.length}
              onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) props.onLength(Math.max(1, Math.min(120, Math.round(value)))) }} />s</label>
          </div>
        </div>
        <div className="find-row">
          <span>How many</span>
          <div className="seg" role="group" aria-label="Number of suggestions">
            {[3, 5, 10].map(count => <button key={count} type="button" aria-pressed={props.count === count} onClick={() => props.onCount(count)}>{count}</button>)}
            <label className="seg-custom"><input type="number" min={1} max={MAX_CLIPS} aria-label="Custom number of suggestions" value={props.count}
              onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) props.onCount(Math.max(1, Math.min(MAX_CLIPS, Math.round(value)))) }} /></label>
          </div>
        </div>
        <button type="button" className="button primary find-go" disabled={props.running || props.loading || folder.searching}
          onClick={search}><Sparkles size={14} /> {props.moments.length ? 'Find again' : 'Find clips'}</button>
      </div>
      {!searchFolder && <>
      {props.running ? <div className="find-progress">
        <p role="status">{props.message}</p>
        <button className="button outline small" onClick={props.onStop} disabled={props.stopping}>{props.stopping ? 'Stopping…' : 'Stop'}</button>
        <div className="thin-bar"><i style={{ width: `${Math.round((props.progress ?? 0) * 100)}%` }} /></div>
      </div> : props.message ? <p className="find-status" role="status">{props.message}</p>
        : !props.moments.length && <p className="find-status">{props.preferences.aiProvider === 'local'
          ? <>The transcript is searched on this device. <button type="button" className="link-button" onClick={props.onOpenAiSettings}>Use Claude Code, Codex or OpenCode instead</button></>
          : `The transcript text is sent to ${agentMeta(props.preferences.aiProvider).name} to pick the clips.`}</p>}
      {props.moments.length > 0 && <ol className="find-results">{props.moments.map((moment, index) => {
        const key = momentKey(moment)
        const added = props.clips.some(clip => clip.start === moment.start && clip.end === moment.end)
        return <li key={key} className={props.picks.has(key) && !added ? 'picked' : ''}>
          <input type="checkbox" className="check" checked={added || props.picks.has(key)} disabled={added}
            aria-label={`Select suggestion ${index + 1}`} onChange={() => props.onTogglePick(key)} />
          <button type="button" className="find-thumb" style={{ aspectRatio: props.aspect }} disabled={!props.canPreview}
            aria-label={`Preview suggestion ${index + 1}`} title="Preview" onClick={() => props.onPreview(moment)}>
            {props.pictures[moment.start] && <img alt="" src={props.pictures[moment.start]} />}<Play size={16} aria-hidden="true" /></button>
          <span className="find-text">
            <small><span className="duration-chip">{clipDuration(moment.end - moment.start)}</span> {stamp(moment.start)}
              <span className="find-rank" title="Order the AI ranked this suggestion">{added ? <><Check size={13} /> Added</> : `#${index + 1}`}</span></small>
            <q title={moment.text}>{moment.text}</q>
            {moment.reason && <small className="find-reason" title={moment.reason}>{moment.reason}</small>}</span>
        </li>
      })}</ol>}
      {props.moments.length > 0 && <div className="find-footer">
        <span>{props.pickedCount} selected</span>
        <button className="button outline small" disabled={props.running} onClick={props.onClearMoments}>Clear</button>
        <button className="button primary small" disabled={props.addDisabled || !props.pickedCount}
          onClick={props.onAddPicked}>{props.pickedCount ? `Add ${props.pickedCount} ${props.pickedCount === 1 ? 'clip' : 'clips'}` : 'Add clips'}</button>
      </div>}
      </>}
    </>}
    {folder.multiple && <div ref={folder.results} className="folder-search" hidden={!searchFolder || props.tab !== 'find'} />}
    {props.tab === 'time' && <div className="find-time">
      <div className="field-label">Parts of the trim range</div>
      <div className="seg wide split-mode" role="group" aria-label="Split behavior">
        <button type="button" aria-pressed={split.mode === 'mark'} onClick={() => split.onMode('mark')}>Only mark them</button>
        <button type="button" aria-pressed={split.mode === 'add'} onClick={() => split.onMode('add')}>Add as clips</button>
      </div>
      <p className="find-status" id="split-outcome">{split.detail}</p>
      <div className="field-label">Split every</div>
      <div className="find-presets" role="group" aria-label="Split the trim range" aria-describedby="split-outcome">
        {[15, 30, 60, 120, 300].map(seconds => <button key={seconds} type="button" className="find-preset" disabled={split.disabled}
          aria-label={seconds < 60 ? `Every ${seconds} seconds` : `Every ${seconds / 60} min`} onClick={() => split.every(seconds)}>{seconds < 60 ? `${seconds}s` : `${seconds / 60} min`}</button>)}
      </div>
      <button type="button" className="button outline small" disabled={split.disabled} onClick={split.atPlayhead}><Split size={13} /> Split in two at the playhead</button>
    </div>}
  </section>
}

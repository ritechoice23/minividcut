import { MOD } from './shared/keys.ts'
import { useEffect, useMemo, useState } from 'react'
import { CAPABILITIES, editCapabilities, type Capability } from './edit-capabilities.ts'
import type { ReactNode } from 'react'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'
import { confirm } from '@tauri-apps/plugin-dialog'
import { ArrowDownToLine, ArrowLeft, AudioLines, Clapperboard, Film, Info, Keyboard, LoaderCircle, Monitor, Music2, RefreshCw, Scissors, Search, Share2, Smartphone, Sparkles, Video } from 'lucide-react'
import type { AppUpdate } from './useAppUpdate'
import { fileNameExample, QUALITY_OPTIONS } from './preferences'
import { Choice } from './ui/controls'
import type { FileNameParts, Preferences } from './preferences'
import { useFixedShortcuts, useShortcuts } from './shortcuts'
import { AgentSetup } from './AgentSetup'
import { YouTubeSetup } from './YouTubeSetup'
import { TikTokSetup } from './TikTokSetup'
import { MetaSetup } from './MetaSetup'
import { agentMeta } from './agents'
import { megabytes as modelBytes, useCutoutModels } from './recording/cutout'
import { ModelPicker } from './recording/ModelPicker'
import { SearchModelCard } from './SearchModels'
import { EditKeysSettings } from './EditKeysSettings'
import { KeysSettings } from './KeysSettings'
import { CLIP_ACTIONS, CLIP_FIXED_KEYS, clipKeyOf } from './clip-actions'
import { openFeedback, reportProblem } from './feedback'
import { ProblemLog } from './ProblemLog'
import { ClipOutputFields } from './ClipOutputFields'
import { EXPORT_PRESETS, LOUDNESS_OPTIONS, presetFor, SIZE_OPTIONS } from './edit-presets'

const MODEL_INFO = {
  speech: { name: 'Speech · Parakeet TDT 0.6B', description: 'Transcript, captions and the timeline Words lane', icon: AudioLines },
  language: { name: 'Language · LFM2.5 350M', description: 'Find Clips and AI titles', icon: Sparkles },
}
type LocalModel = { id: keyof typeof MODEL_INFO; bytes: number; installed: boolean }
export type Section = 'exporting' | 'youtube' | 'tiktok' | 'meta' | 'ai' | 'editing' | 'shortcuts' | 'updates' | 'about'
const SECTIONS: { id: Section; label: string; icon: ReactNode }[] = [
  { id: 'exporting', label: 'Exporting', icon: <ArrowDownToLine size={16} /> },
  { id: 'youtube', label: 'YouTube', icon: <Clapperboard size={16} /> },
  { id: 'tiktok', label: 'TikTok', icon: <Music2 size={16} /> },
  { id: 'meta', label: 'Facebook & Instagram', icon: <Share2 size={16} /> },
  { id: 'ai', label: 'AI', icon: <Sparkles size={16} /> },
  { id: 'editing', label: 'Editing', icon: <Film size={16} /> },
  { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard size={16} /> },
  { id: 'updates', label: 'Updates', icon: <RefreshCw size={16} /> },
  { id: 'about', label: 'About', icon: <Info size={16} /> },
]
/** What each capability means to the person deciding whether to ship it. */
const CAPABILITY_TEXT: Record<Capability, { label: string; hint: string }> = {
  assistant: { label: 'Assistant editing', hint: 'The AI editor, its tools and drafts. Off, the panel says so and the settings panel takes its place.' },
  styles: { label: 'Editing styles', hint: 'The Styles shelf and styles made from a reference. Off, your timeline is unaffected.' },
  renderer: { label: 'Export', hint: 'Writing the finished video to a file. Off, edits are still saved and a later version can export them.' },
}
const NAME_PARTS: [keyof FileNameParts, string][] = [['video', 'Original video name'], ['number', 'Clip number'], ['title', 'Clip title']]
const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`
const kilobytes = (bytes: number) => bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`

function updateSummary(status: AppUpdate['status']): string {
  switch (status.phase) {
    case 'checking': return 'Checking for updates…'
    case 'current': return 'You’re up to date'
    case 'available': return `Version ${status.info.version} is available`
    case 'downloading': return status.finished ? 'Verifying update…'
      : status.percent === null ? 'Downloading…' : `Downloading update · ${status.percent}%`
    case 'ready': return `Version ${status.info.version} is downloaded`
    case 'installing': return 'Installing update… MiniVidCut will restart'
    case 'error': return status.message
    default: return 'Check for a newer version'
  }
}

function Switch({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: () => void; disabled?: boolean }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange} />
}

function Row({ title, detail, children, hidden }: { title: ReactNode; detail?: ReactNode; children?: ReactNode; hidden?: boolean }) {
  if (hidden) return null
  return <div className="settings-row"><div className="settings-row-text"><b>{title}</b>{detail && <small>{detail}</small>}</div>{children}</div>
}

export function Settings({
  open, onClose, onModelsChanged, update, preferences, onPreferences, projectName, projectMeta, section,
  autoTitles, onToggleAutoTitles, exportFolder, onChooseExportFolder, onClearExportFolder,
}: {
  open: boolean; onClose: () => void; onModelsChanged: (removed: boolean) => void; update: AppUpdate
  /** Opens on this section when set, for example from a link in the Find panel. */
  section?: Section
  preferences: Preferences; onPreferences: (preferences: Preferences) => void
  projectName: string; projectMeta: string
  autoTitles: boolean; onToggleAutoTitles: () => void
  exportFolder: string; onChooseExportFolder: () => void; onClearExportFolder: () => void
}) {
  const SHORTCUTS = useShortcuts(preferences.clipKeys)
  const FIXED_SHORTCUTS = useFixedShortcuts()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<Section>('exporting')
  const [models, setModels] = useState<LocalModel[]>([])
  const [version, setVersion] = useState('')
  const [pending, setPending] = useState<{ id: LocalModel['id']; install: boolean } | null>(null)
  const cutout = useCutoutModels(open)
  const [comparing, setComparing] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [status, setStatus] = useState('')
  /** Size of the saved transcripts that spare the speech model from listening twice. */
  const [savedBytes, setSavedBytes] = useState(0)
  const toggleNamePart = (key: keyof FileNameParts) => {
    const next = { ...preferences.fileNameParts, [key]: !preferences.fileNameParts[key] }
    if (next.video || next.number || next.title) onPreferences({ ...preferences, fileNameParts: next })
  }
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K]) => onPreferences({ ...preferences, [key]: value })
  const able = editCapabilities(preferences, { desktop: isTauri() })

  useEffect(() => {
    if (!open || pending) return
    let active = true
    void invoke<number>('transcript_cache_bytes').then(bytes => { if (active) setSavedBytes(bytes) }).catch(() => {})
    void invoke<LocalModel[]>('local_models').then(result => {
      if (active) setModels(result)
    }).catch(() => {
      if (active) setStatus('Couldn’t check downloaded models.')
    })
    return () => { active = false }
  }, [open, pending])
  useEffect(() => { if (open && section) setActive(section) }, [open, section])
  useEffect(() => { if (open && !version) void getVersion().then(setVersion).catch(() => {}) }, [open, version])
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input')) return
      onClose()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open, onClose])

  async function changeModel(model: LocalModel) {
    const name = MODEL_INFO[model.id].name
    if (model.installed && !await confirm(
      `Remove ${name} from this device? You can download it again whenever you need it.`,
      { title: 'Remove model?', okLabel: 'Remove' },
    )) return
    setPending({ id: model.id, install: !model.installed })
    setStatus(model.installed ? 'Removing model…' : 'Starting download…')
    setProgress(null)
    try {
      const channel = new Channel<string>()
      channel.onmessage = message => {
        if (model.installed) return
        const percent = message.match(/(\d+)%$/)
        setProgress(percent ? Number(percent[1]) : null)
        setStatus(message)
      }
      await invoke('manage_local_model', { id: model.id, install: !model.installed, progress: channel })
      onModelsChanged(model.installed)
      setModels(await invoke<LocalModel[]>('local_models'))
      setStatus(model.installed ? `${name} removed.` : `${name} is ready.`)
    } catch (error) {
      const text = typeof error === 'string' ? error : ''
      setStatus(text === 'Download canceled.' || text === 'Caption generation canceled.' ? 'Download canceled.'
        : text.startsWith('Wait for ') ? text : 'Couldn’t update the model. Try again.')
    } finally {
      setPending(null)
      setProgress(null)
    }
  }

  const match = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (...text: string[]) => !words.length || words.every(word => text.join(' ').toLowerCase().includes(word))
  }, [query])
  const used = models.filter(model => model.installed).reduce((sum, model) => sum + model.bytes, 0)
  const updateAction = update.status.phase === 'available'
    ? <button className="button primary small" onClick={() => void update.download()}><ArrowDownToLine size={14} /> Download update</button>
    : update.status.phase === 'ready'
      ? <button className="button primary small" onClick={() => void update.install()}><RefreshCw size={13} /> Restart to update</button>
      : update.status.phase === 'error'
        ? <button className="button outline small" onClick={() => void update.retry()}><RefreshCw size={13} /> Retry</button>
        : update.status.phase === 'downloading'
          ? <button className="button outline small" onClick={() => update.setDetailsOpen(true)}>View progress</button>
          : <button className="button outline small" disabled={update.status.phase !== 'idle' && update.status.phase !== 'current'}
          onClick={() => void update.checkForUpdates(true)}>{update.status.phase === 'checking' ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />} Check now</button>

  const show = {
    folder: match('save clips to export folder location'),
    format: match('default format vertical landscape 9:16 16:9 shape'),
    quality: match('default quality compact compatible lossless'),
    names: match('file names title number'),
    openFolder: match('open folder when export finishes'),
    clipOutput: match('export preset size resolution 4k 720p 1080p frame rate fps even out loudness volume normalize audio sound quiet loud'),
    youtube: match('youtube channel connect publish upload google account sign in disconnect shorts'),
    tiktok: match('tiktok account connect publish upload drafts sign in disconnect shorts'),
    meta: match('facebook instagram meta page account connect publish upload reels sign in disconnect'),
    models: match('ai assistant claude code codex opencode sign in connect models speech language download remove parakeet lfm captions find titles storage search by picture shots siglip'),
    autoTitles: match('auto title new clips ai name'),
    autoTranscribe: match('transcribe automatically transcription words speech listen when video opens'),
    gpu: match('graphics card gpu faster speed acceleration'),
    capabilities: match('editing edits capability capabilities assistant styles export renderer turn off disable rollout staged'),
    shortcuts: match('shortcuts keyboard keys', ...SHORTCUTS.flat()),
    updates: match('updates check version'),
    background: match('download updates background'),
    about: match('about version creator license notices recording check camera microphone diagnostics feedback report problem bug issue request feature idea help support contact github details errors'),
  }
  const visible = {
    exporting: show.folder || show.format || show.quality || show.names || show.openFolder || show.clipOutput,
    youtube: show.youtube,
    tiktok: show.tiktok,
    meta: show.meta,
    ai: show.models || show.gpu || show.autoTitles || show.autoTranscribe,
    editing: show.capabilities,
    shortcuts: show.shortcuts,
    updates: show.updates || show.background,
    about: show.about,
  }

  const shown = Object.fromEntries(SECTIONS.map(({ id }) => [id, visible[id] && (query ? true : active === id)])) as Record<Section, boolean>

  return <section className="settings-page" aria-label="Settings" hidden={!open}>
    <div className="settings-heading">
      <h1 className="display-title">Settings</h1>
      <button className="pill settings-back" onClick={onClose}><ArrowLeft size={14} /> Back to editor <kbd>Esc</kbd></button>
    </div>
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        <label className="settings-search"><Search size={15} aria-hidden="true" />
          <input type="search" placeholder="Search settings" aria-label="Search settings" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        {SECTIONS.map(section => <button key={section.id} className="settings-link" disabled={!visible[section.id]}
          aria-current={shown[section.id] && (!query || active === section.id) ? 'page' : undefined}
          onClick={() => { setQuery(''); setActive(section.id) }}>
          {section.icon} {section.label}</button>)}
        <p className="settings-version">MiniVidCut {version}<br />Your videos stay on this PC unless you publish them.{preferences.aiProvider !== 'local' && <><br />Text{preferences.aiFrames[preferences.aiProvider] ? ' and small stills of your edits go' : ' about your videos goes'} to {agentMeta(preferences.aiProvider).name}.</>}</p>
      </nav>
      <div className="settings-content">
          {shown.exporting && <section className="settings-card" id="settings-exporting">
            <h2>Exporting</h2><p className="lead">Set these once and Export never asks again.</p>
            <Row hidden={!show.folder} title="Save clips to" detail={<span className="mono" title={exportFolder || undefined}>{exportFolder || 'Not set — you are asked for each export'}</span>}>
              <button className="button outline small" onClick={onChooseExportFolder}>{exportFolder ? 'Change' : 'Choose'}</button>
              {exportFolder && <button className="button ghost small" onClick={onClearExportFolder}>Ask every time</button>}
            </Row>
            <Row hidden={!show.format} title="Default format" detail="New projects start in this shape">
              <div className="seg" role="group" aria-label="Default format">
                <button aria-pressed={preferences.defaultFormat === 'portrait'} onClick={() => set('defaultFormat', 'portrait')}><Smartphone size={13} /> Vertical 9:16</button>
                <button aria-pressed={preferences.defaultFormat === 'landscape'} onClick={() => set('defaultFormat', 'landscape')}><Monitor size={13} /> 16:9</button>
              </div>
            </Row>
            <Row hidden={!show.quality} title="Default quality" detail={QUALITY_OPTIONS.find(option => option.value === preferences.defaultQuality)?.detail}>
              <div className="seg" role="group" aria-label="Default quality">
                {QUALITY_OPTIONS.map(option => <button key={option.value} aria-pressed={preferences.defaultQuality === option.value}
                  onClick={() => set('defaultQuality', option.value)}>{option.title}</button>)}
              </div>
            </Row>
            <Row hidden={!show.names} title="File names" detail={<>Pick what goes in each file name. Example: <span className="mono">{fileNameExample(preferences.fileNameParts)}.mp4</span></>}>
              <div className="seg" role="group" aria-label="File name parts">
                {NAME_PARTS.map(([key, label]) => <button key={key} aria-pressed={preferences.fileNameParts[key]}
                  onClick={() => toggleNamePart(key)}>{label}</button>)}
              </div>
            </Row>
            <Row hidden={!show.openFolder} title="Open folder when export finishes">
              <Switch label="Open folder when export finishes" checked={preferences.openFolderAfterExport} onChange={() => set('openFolderAfterExport', !preferences.openFolderAfterExport)} />
            </Row>
            {show.clipOutput && <ClipOutputFields output={preferences} onChange={output => onPreferences({ ...preferences, ...output })}
              row={(title, detail, control) => <Row title={title} detail={detail}>{control}</Row>} />}
          </section>}
          {shown.youtube && <section className="settings-card" id="settings-youtube">
            <h2>YouTube</h2><p className="lead">Connect your channels to publish clips straight from the export window. You can connect more than one.</p>
            <YouTubeSetup visible={open} />
          </section>}
          {shown.tiktok && <section className="settings-card" id="settings-tiktok">
            <h2>TikTok</h2><p className="lead">Connect your accounts to send clips to your TikTok drafts from the export window. You can connect more than one.</p>
            <TikTokSetup visible={open} />
          </section>}
          {shown.meta && <section className="settings-card" id="settings-meta">
            <h2>Facebook & Instagram</h2><p className="lead">Connect your Facebook Pages, and the Instagram accounts linked to them, to publish clips as Reels from the export window. You can connect more than one.</p>
            <MetaSetup visible={open} />
          </section>}
          {shown.updates && <section className="settings-card" id="settings-updates">
            <h2>Updates</h2>
            <Row hidden={!show.updates} title={updateSummary(update.status)} detail={version ? `Installed version ${version}` : undefined}>{updateAction}</Row>
            <Row hidden={!show.background} title="Download updates in the background" detail="You’re always asked before the app restarts">
              <Switch label="Download updates in the background" checked={preferences.backgroundUpdates} onChange={() => set('backgroundUpdates', !preferences.backgroundUpdates)} />
            </Row>
          </section>}
          {shown.ai && <section className="settings-card" id="settings-ai">
            <h2>AI</h2><p className="lead">Choose what finds your clips and writes their titles. Use an assistant you already have, or run everything on this PC.</p>
            {show.models && <AgentSetup visible={open} preferences={preferences} onPreferences={onPreferences} localReady={models.some(model => model.id === 'language' && model.installed)} />}
            {show.models && <h3 className="agent-subhead">On this device</h3>}
            {show.models && <p className="lead">Download once. These run offline on your PC.</p>}
            {show.models && models.map(model => {
              const { name, description, icon: Icon } = MODEL_INFO[model.id]
              const busy = pending?.id === model.id
              return <div className="model-card" key={model.id}>
                <span className="model-icon"><Icon size={19} /></span>
                <div className="settings-row-text"><b>{name}</b><small>{description} · {megabytes(model.bytes)}</small>
                  {busy && pending.install && <>
                    <span className="thin-bar"><i style={{ width: `${progress ?? 0}%` }} /></span>
                    <small role="status">{status}</small>
                  </>}
                </div>
                {busy ? pending.install
                  ? <button className="button outline small" onClick={() => void invoke('cancel_model_download', { id: model.id }).catch(() => {})}>Cancel</button>
                  : <LoaderCircle size={16} className="spin" aria-label="Removing" />
                  : model.installed ? <>
                    <span className="ok-chip">✓ Ready</span>
                    <button className="button ghost small" disabled={pending !== null} aria-label={`Remove ${name}`} onClick={() => void changeModel(model)}>Remove</button>
                  </> : <button className="button outline small" disabled={pending !== null} aria-label={`Download ${name}`}
                    onClick={() => void changeModel(model)}><ArrowDownToLine size={14} /> Download</button>}
              </div>
            })}
            {show.models && cutout.overview?.supported && <div className="model-card">
              <span className="model-icon"><Video size={19} /></span>
              <div className="settings-row-text"><b>Background removal</b>
                <small>Replace the wall behind a camera while recording · {cutout.overview.models.filter(model => model.installed).length
                  ? `${cutout.overview.models.filter(model => model.installed).map(model => model.name).join(', ')} · ${modelBytes(cutout.overview.models.filter(model => model.installed).reduce((sum, model) => sum + model.bytes, 0) + cutout.overview.runtimeBytes)}`
                  : 'Not downloaded'}</small></div>
              <button className="button outline small" onClick={() => setComparing(true)}>{cutout.overview.models.some(model => model.installed) ? 'Manage' : 'Choose'}</button>
            </div>}
            {show.models && open && <SearchModelCard onChange={cutout.refresh} />}
            {comparing && <ModelPicker models={cutout} value="" onChoose={id => void cutout.choose(id)} onClose={() => setComparing(false)} />}
            {show.models && status && !pending && <p className="settings-status" role="status">{status}</p>}
            <Row hidden={!show.models} title="Saved transcripts"
              detail={`${savedBytes ? kilobytes(savedBytes) : 'Nothing saved yet'} · videos are only listened to once, so searches, captions and titles reuse them`}>
              <button className="button ghost small" disabled={!savedBytes} onClick={() => {
                void invoke('clear_transcript_cache').then(() => setSavedBytes(0)).catch(() => setStatus('Couldn’t clear the saved transcripts.'))
              }}>Clear</button>
            </Row>
            <Row hidden={!show.gpu} title="Use my graphics card" detail="Finds clips and writes titles faster when this PC has one. Turn off if it causes problems.">
              <Switch label="Use my graphics card" checked={preferences.aiUseGpu} onChange={() => set('aiUseGpu', !preferences.aiUseGpu)} />
            </Row>
            <Row hidden={!show.autoTranscribe} title="Transcribe automatically" detail="Transcribe videos opened in Clips and video or audio imported into Edits in the background.">
              <Switch label="Transcribe videos automatically" checked={preferences.autoTranscribe} onChange={() => set('autoTranscribe', !preferences.autoTranscribe)} />
            </Row>
            <Row hidden={!show.autoTitles} title="Auto-title new clips" detail="Name each clip from what is said in it">
              <Switch label="Auto-title new clips" checked={autoTitles} onChange={onToggleAutoTitles} />
            </Row>
            {show.models && <p className="settings-foot">Using {megabytes(used)} on this device</p>}
          </section>}
          {shown.editing && <section className="settings-card" id="settings-editing">
            <h2>Editing</h2><p className="lead">Parts of the Edits workspace can be turned off, so a version can ship without one of them.
              Whatever is off, an edit still opens, cuts, undoes and saves.</p>
            {CAPABILITIES.map(name => {
              const { label, hint } = CAPABILITY_TEXT[name]
              const blocked = !able[name].on && preferences.editSwitches[name]
              return <label key={name} className="settings-row">
                <input type="checkbox" checked={preferences.editSwitches[name]}
                  onChange={event => set('editSwitches', { ...preferences.editSwitches, [name]: event.target.checked })} />
                <span className="settings-row-text"><b>{label}</b><small>{blocked ? able[name].why : hint}</small></span>
              </label>
            })}
            <Row title="Export preset" detail="Sets the size, frame rate and loudness together for where the video is going. You can still change each one below.">
              <Choice label="Export preset" value={presetFor(preferences)?.id ?? 'custom'} options={[...EXPORT_PRESETS.map(preset => ({ value: preset.id, label: preset.label })), { value: 'custom', label: 'Custom' }]}
                onChange={value => { const preset = EXPORT_PRESETS.find(entry => entry.id === value); if (preset) onPreferences({ ...preferences, editResolution: preset.height, editFps: preset.fps, editLoudness: preset.loudness }) }} />
            </Row>
            <Row title="Export size" detail="The height of an exported edit. A wide edit is as wide as it is for 16:9, a tall one the other way around. Larger takes longer.">
              <Choice label="Export size" value={preferences.editResolution} options={SIZE_OPTIONS}
                onChange={value => set('editResolution', value)} />
            </Row>
            <Row title="Export frame rate" detail="24 for a film look, 30 for most things, 60 for fast motion and screen recordings.">
              <Choice label="Export frame rate" value={preferences.editFps} options={[24, 30, 60].map(value => ({ value, label: value + ' fps' }))}
                onChange={value => set('editFps', value)} />
            </Row>
            <Row title="Export loudness" detail="Levels the whole mix of an exported edit to one volume, so a quiet voice and a loud song sit together. 14 LUFS suits TikTok, Reels and YouTube; 23 LUFS suits TV.">
              <Choice label="Export loudness" value={preferences.editLoudness} options={[{ value: 0, label: 'Keep as mixed' }, ...LOUDNESS_OPTIONS]}
                onChange={value => set('editLoudness', value)} />
            </Row>
          </section>}
          {shown.shortcuts && <section className="settings-card" id="settings-shortcuts">
            <h2>Shortcuts</h2>
            <KeysSettings title="Clips shortcuts" intro={`Each action can have up to three keys. Press Escape to cancel. Space, Esc, ${MOD} K, undo and redo stay as they are.`}
              actions={CLIP_ACTIONS} keys={preferences.clipKeys} onChange={next => set('clipKeys', next)} query={query} fixed={CLIP_FIXED_KEYS} read={clipKeyOf} />
            <dl className="shortcut-list">{FIXED_SHORTCUTS.filter(([label, key]) => match(label, key, 'shortcuts keyboard keys')).map(([label, key]) =>
              <div key={label}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
            <EditKeysSettings keys={preferences.editKeys} onChange={next => set('editKeys', next)} query={query} />
          </section>}
          {shown.about && <section className="settings-card" id="settings-about">
            <h2>About</h2>
            <RecordingCheck />
            <ProblemLog />
            <Row title={<span className="settings-product"><span className="brand-mark"><Scissors size={14} /></span> MiniVidCut {version}</span>} detail="Turn long videos into shorts with less editing">
              <a className="button ghost small" href="https://github.com/ritechoice23/minividcut/releases" target="_blank" rel="noopener noreferrer">What’s new</a>
            </Row>
            <Row title="Feedback" detail="Report a problem or request a feature">
              <button type="button" className="button outline small" onClick={() => openFeedback()}>Send feedback</button>
            </Row>
            <Row title={<><a className="source-arrow-link" href="https://github.com/ritechoice23" target="_blank" rel="noopener noreferrer"
              aria-label="Open Daramola Babatunde’s GitHub profile" title="Open Source">↗</a> <strong>Daramola Babatunde</strong></>}
              detail="Creator · MIT license · third-party notices are installed with the app" />
          </section>}
          {!Object.values(visible).some(Boolean) && <p className="settings-status">No setting matches “{query}”.</p>}
      </div>
    </div>
    <p className="settings-saved">Changes save automatically</p>
  </section>
}


function RecordingCheck() {
  const [devices, setDevices] = useState(false)
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState('')
  const [notice, setNotice] = useState('')
  async function run() {
    setRunning(true)
    setNotice('')
    setReport('')
    try {
      setReport(await invoke<string>('recording_check', { devices }))
    } catch (error) {
      setNotice(String(error))
    } finally {
      setRunning(false)
    }
  }
  return <div>
    <h3>Recording check</h3>
    <p>Encode and play back five seconds of generated video and sound. The temporary file is deleted after the check.</p>
    <label><input type="checkbox" checked={devices} disabled={running} onChange={event => setDevices(event.target.checked)} />
      Also open each camera and microphone for two seconds. Nothing from them is saved.</label>
    <p><button type="button" className="button outline small" disabled={running} onClick={() => void run()}>
      {running ? 'Checking recording…' : 'Run recording check'}</button></p>
    {report && <>
      <pre style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>{report}</pre>
      <p>You can read and change the report before you send it. It becomes public.</p>
      <button type="button" className="button outline small" onClick={() => void navigator.clipboard.writeText(report)
        .then(() => setNotice('Report copied.'), () => setNotice('Select the report and copy it manually.'))}>Copy report</button>{' '}
      <button type="button" className="button outline small" onClick={() => reportProblem('Recording problem', `Recording check\n\n${report}`)}>Send this report</button>
    </>}
    <p role="status">{notice}</p>
  </div>
}

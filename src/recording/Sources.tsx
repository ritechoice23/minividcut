import { unavailable } from '../workspace'
import { useCapture } from './capabilities'
import { useEffect, useRef, useState } from 'react'
import {
  AppWindow, ChevronDown, Crop, Eye, EyeOff, LockKeyhole, Mic, Monitor, MonitorUp, Plus, RefreshCw, RotateCw, Smartphone, Video, Volume2, Webcam,
} from 'lucide-react'
import { paint } from './client'
import { Mixer, type MixerActions } from './Mixer'
import { Menu, PanelTabs, Switch, type MenuItem } from './parts'
import { sourceDetail, type Listening } from './studio'
import { isPicture, isScreen, type Input, type Session, type Source, type Speaker } from './types'

export type SourceActions = MixerActions & {
  phone: () => void; share: () => void; shareArea: () => void; toggle: (id: string) => void; refresh: () => void; select: (id: string) => void
  /** Windows mode: tick several windows. */
  shareWindows: () => void
  /** Shown while windows chosen in Windows mode are in the session. */
  followFocus: { on: boolean; set: (on: boolean) => void } | null
}

const deviceIcon = (input: Input, size: number) => input.kind === 'camera' ? <Webcam size={size} /> : <Mic size={size} />

function Thumbnail({ source }: { source: Source }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => paint(source.id, picture => {
    canvas.current?.getContext('2d')?.drawImage(picture, 0, 0, 104, 88)
    setSeen(true)
  }), [source.id])
  const showing = seen && source.status !== 'lost' && source.status !== 'released'
  return <span className={`rec-thumb${isScreen(source.kind) ? ' screen' : ''}`}>
    <canvas ref={canvas} width={104} height={88} hidden={!showing} aria-hidden="true" />
    {!showing && (source.kind === 'phone' ? <Smartphone size={20} /> : isScreen(source.kind) ? <Monitor size={22} /> : <Video size={20} />)}
  </span>
}

export function Sources({ session, inputs, outputs, listening, shown, selected, cropped, screenSupported, scanning, naming, setNaming, actions }: {
  session: Session; inputs: Input[]; outputs: Speaker[]; listening: Listening; shown: string[]; selected: string | null; cropped: (id: string) => boolean; screenSupported: boolean; scanning: boolean
  naming: string | null; setNaming: (id: string | null) => void; actions: SourceActions
}) {
  const capture = useCapture()!
  const pictures = session.sources.filter(source => isPicture(source.kind))
  const system = session.sources.find(source => source.kind === 'system')
  const screens = pictures.filter(source => isScreen(source.kind))
  const spare = inputs.filter(input => !session.sources.some(source => source.deviceId === input.id))
  const [panel, setPanel] = useState('Sources')
  useEffect(() => {
    if (naming && session.sources.some(source => source.id === naming && source.kind === 'microphone')) setPanel('Audio')
  }, [naming, session.sources])
  const items: MenuItem[] = []
  if (capture.phone) items.push({
    group: 'Capture', label: 'Phone camera…', detail: 'Scan a QR code over Wi-Fi', icon: <Smartphone size={17} />,
    run: () => { setPanel('Sources'); actions.phone() },
  })
  if (screenSupported) items.push(
    { group: 'Capture', label: 'Screen or window…', detail: 'Choose what to share', icon: <MonitorUp size={17} />, run: actions.share },
    ...capture.chosenWindows ? [{ group: 'Capture', label: 'Windows…', detail: 'Only the windows you tick', icon: <AppWindow size={17} />, run: () => { setPanel('Sources'); actions.shareWindows() } }] : [],
    { group: 'Capture', label: 'Screen area…', detail: 'Draw a region before adding it', icon: <Crop size={17} />, run: actions.shareArea })
  for (const kind of ['camera', 'microphone']) {
    for (const input of spare.filter(device => device.kind === kind)) {
      items.push({ group: kind === 'camera' ? 'Cameras' : 'Audio', label: input.name, icon: deviceIcon(input, 17), run: () => {
        setPanel(kind === 'microphone' ? 'Audio' : 'Sources')
        actions.add(input)
      } })
    }
  }
  if (capture.systemAudio && !system) items.push({ group: 'Audio', label: 'System audio', detail: 'Everything this computer plays', icon: <Volume2 size={17} />, run: () => { setPanel('Audio'); actions.addSystem() } })
  items.push({ group: 'Devices', label: 'Refresh devices', icon: <RefreshCw size={16} />, run: actions.refresh })

  return <aside className="rec-side left" aria-label="Sources and sound">
    <PanelTabs label="Input tools" tabs={['Sources', 'Audio', 'Devices']} value={panel} onSelect={setPanel} />
    {panel === 'Sources' && <section data-menu="sources">
      <div className="rec-row"><strong>Sources</strong><i />
        <Menu label="Add a source" className="rec-button" items={items}><Plus size={16} /> Add <ChevronDown size={14} /></Menu></div>
      {!pictures.length && !spare.some(input => input.kind === 'camera') && <p className="rec-hint">Use Add to choose a video source.</p>}
      {pictures.map(source => {
        const visible = shown.includes(source.id)
        const broken = Boolean(source.failure) || source.status === 'lost'
        return <div key={source.id} data-menu={`source:${source.id}`} className={`rec-source${selected === source.id ? ' selected' : ''}${broken ? ' broken' : ''}`}>
          <button type="button" className="rec-source-main" aria-pressed={selected === source.id} onClick={() => actions.select(source.id)}>
            <Thumbnail source={source} />
            <span><b>{source.label}</b><small title={source.failure?.message ?? source.device}>{sourceDetail(source)}</small></span>
          </button>
          {broken && <button type="button" className="rec-icon" aria-label={`Reconnect ${source.label}`} title="Reconnect" onClick={() => actions.reconnect(source.id)}><RotateCw size={16} /></button>}
          <button type="button" className="rec-icon" aria-label={`${visible ? 'Hide' : 'Show'} ${source.label}`} aria-pressed={visible}
            title={visible ? 'Hide from the recording. Sound is not affected.' : 'Show in the recording'} onClick={() => actions.toggle(source.id)}>
            {visible ? <Eye size={16} /> : <EyeOff size={16} />}</button>
        </div>
      })}
      {/* Cameras the computer can see but that are not open. Nothing is captured until one is turned on. */}
      {spare.filter(input => input.kind === 'camera').map(input => <div key={input.id} className="rec-source idle" data-menu={`device:${input.id}`}>
        <button type="button" className="rec-source-main" title={`Turn on ${input.name}. It is not recording until you do.`} aria-label={`Turn on ${input.name}`} onClick={() => actions.add(input)}>
          <span className="rec-thumb"><Webcam size={20} /></span>
          <span><b>{input.name}</b><small>Off · turn on to use</small></span>
        </button>
        <button type="button" className="rec-icon" aria-label={`Turn on ${input.name}`} title="Turn on" onClick={() => actions.add(input)}><EyeOff size={16} /></button>
      </div>)}
      {actions.followFocus && <div className="rec-row rec-follow">
        <span>Follow my focus<small>The window you click into takes the main place</small></span>
        <Switch label="Follow my focus" on={actions.followFocus.on} onChange={actions.followFocus.set} />
      </div>}
      {screens.length
        ? <div className="rec-row rec-muted rec-scope"><LockKeyhole size={16} /> {screens.some(source => source.kind === 'display' && !cropped(source.id)) ? 'Whole display is shared' : screens.some(source => source.kind === 'display') ? 'Only the chosen area is recorded' : 'Window capture only'}</div>
        : null}
    </section>}
    {panel === 'Audio' && <Mixer session={session} outputs={outputs} listening={listening} spare={spare.filter(input => input.kind === 'microphone')} naming={naming} setNaming={setNaming} actions={actions} />}
    {panel === 'Devices' && <section data-menu="sources">
      <div className="rec-row"><strong>Detected devices</strong><i />
        <button type="button" className="rec-icon" aria-label="Look for devices again" title="Look for devices again" onClick={actions.refresh}>
          <RefreshCw size={16} className={scanning ? 'spin' : undefined} /></button></div>
      {spare.map(input => <div key={input.id} className="rec-row rec-device" data-menu={`device:${input.id}`}>
        {deviceIcon(input, 20)}
        <div><span title={input.name}>{input.name}</span><small>Available</small></div><i />
        <button type="button" className="rec-icon" aria-label={`Add ${input.name}`} title="Add" onClick={() => { setPanel(input.kind === 'microphone' ? 'Audio' : 'Sources'); actions.add(input) }}><Plus size={16} /></button>
      </div>)}
      {unavailable(capture).map(reason => <p className="rec-hint" key={reason}>{reason}</p>)}
      {(capture.camera || capture.microphone) && !spare.length && <p className="rec-hint">{scanning ? 'Looking for devices…' : inputs.length ? 'Every connected device is in use.' : 'Connect a camera or microphone.'}</p>}
    </section>}
  </aside>
}

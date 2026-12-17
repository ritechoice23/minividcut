import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown, Crop, Eye, EyeOff, LockKeyhole, Mic, Monitor, MonitorUp, Plus, RefreshCw, RotateCw, Video, Volume2, Webcam,
} from 'lucide-react'
import { paint } from './client'
import { Mixer, type MixerActions } from './Mixer'
import { Menu, type MenuItem } from './parts'
import { sourceDetail } from './studio'
import { isPicture, isScreen, type Input, type Session, type Source } from './types'

export type SourceActions = MixerActions & {
  share: () => void; shareArea: () => void; toggle: (id: string) => void; refresh: () => void; select: (id: string) => void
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
    {!showing && (isScreen(source.kind) ? <Monitor size={22} /> : <Video size={20} />)}
  </span>
}

export function Sources({ session, inputs, shown, selected, cropped, screenSupported, scanning, naming, setNaming, actions }: {
  session: Session; inputs: Input[]; shown: string[]; selected: string | null; cropped: (id: string) => boolean; screenSupported: boolean; scanning: boolean
  naming: string | null; setNaming: (id: string | null) => void; actions: SourceActions
}) {
  const pictures = session.sources.filter(source => isPicture(source.kind))
  const system = session.sources.find(source => source.kind === 'system')
  const screens = pictures.filter(source => isScreen(source.kind))
  const spare = inputs.filter(input => !session.sources.some(source => source.deviceId === input.id))
  const items: MenuItem[] = spare.map(input => ({ label: input.name, icon: deviceIcon(input, 16), run: () => actions.add(input) }))
  if (screenSupported) items.push(
    { label: screens.length ? 'Share another screen…' : 'Share screen…', icon: <MonitorUp size={16} />, run: actions.share },
    { label: 'Screen area…', detail: 'Pick a screen, then draw the part to record', icon: <Crop size={16} />, run: actions.shareArea })
  if (!system) items.push({ label: 'System audio', detail: 'Everything this computer plays', icon: <Volume2 size={16} />, run: actions.addSystem })

  return <aside className="rec-side left" aria-label="Sources and sound">
    <section data-menu="sources">
      <div className="rec-row"><strong>Sources</strong><i />
        <Menu label="Add a source" className="rec-button" items={items}><Plus size={16} /> Add <ChevronDown size={14} /></Menu></div>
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
      {screens.length
        ? <div className="rec-row rec-muted rec-scope"><LockKeyhole size={16} /> {screens.some(source => source.kind === 'display' && !cropped(source.id)) ? 'Whole display is shared' : screens.some(source => source.kind === 'display') ? 'Only the chosen area is recorded' : 'Window capture only'}</div>
        : <button type="button" className="rec-button wide" disabled={!screenSupported} onClick={actions.share}
          title={screenSupported ? undefined : 'This version of Windows cannot share a screen'}><MonitorUp size={16} /> Share screen</button>}
    </section>
    <Mixer session={session} spare={spare.filter(input => input.kind === 'microphone')} naming={naming} setNaming={setNaming} actions={actions} />
    <section data-menu="sources">
      <div className="rec-row"><strong>Detected devices</strong><i />
        <button type="button" className="rec-icon" aria-label="Look for devices again" title="Look for devices again" onClick={actions.refresh}>
          <RefreshCw size={16} className={scanning ? 'spin' : undefined} /></button></div>
      {spare.map(input => <div key={input.id} className="rec-row rec-device" data-menu={`device:${input.id}`}>
        {deviceIcon(input, 20)}
        <div><span title={input.name}>{input.name}</span><small>Available</small></div><i />
        <button type="button" className="rec-icon" aria-label={`Add ${input.name}`} title="Add" onClick={() => actions.add(input)}><Plus size={16} /></button>
      </div>)}
      {!spare.length && <p className="rec-hint">{scanning ? 'Looking for devices…' : inputs.length ? 'Every connected device is in use.' : 'Connect a camera or microphone.'}</p>}
    </section>
  </aside>
}

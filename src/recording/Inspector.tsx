import { useEffect, useState } from 'react'
import { ChevronRight, Crop, Ellipsis, Expand, HardDrive, Lock, Monitor, Pencil, RotateCw, Settings2, ShieldCheck, SlidersHorizontal, Trash2, Video } from 'lucide-react'
import { Colour } from './Colour'
import { defaultFraming, isFull, type Framing } from './layout'
import { Choice, Menu, PanelTabs, NameInput, Slider, Switch } from './parts'
import { adjustmentLabel, hourlySize, megabits, QUALITY_LABEL } from './studio'
import { isScreen, type Control, type Input, type Look, type Output, type Session, type Source } from './types'

export type InspectorActions = {
  replace: (id: string, device: string) => void; pickScreen: (id: string) => void; reconnect: (id: string) => void
  remove: (id: string) => void; rename: (id: string, label: string) => void; look: (id: string, look: Look) => void
  /** An empty value means automatic. */
  control: (id: string, control: string, value: number | null) => void
  cursor: (id: string, shown: boolean) => void; frame: (id: string, change: Partial<Framing>) => void
  crop: (id: string) => void; expand: (id: string) => void; auto: (id: string) => void; shield: (on: boolean) => void; minimize: (on: boolean) => void
  output: (change: Partial<Output>) => void; recommended: () => void; privacy: () => void
}

const CONTROL_LABEL = { exposure: 'Camera exposure', whiteBalance: 'White balance', focus: 'Focus' } as const
const controlValue = (control: Control) => control.auto ? 'Auto' : control.id === 'whiteBalance' ? `${control.value} K` : String(control.value)

/** What the camera itself offers, apart from the corrections made in the picture. */
function CameraControls({ source, onControl }: { source: Source; onControl: InspectorActions['control'] }) {
  if (!source.controls.length) return <p className="rec-hint">This camera has no settings that Windows can change.</p>
  return <>{source.controls.map(control => <div key={control.id}>
    <Slider label={CONTROL_LABEL[control.id]} shown={controlValue(control)} note={control.auto ? 'Auto' : undefined}
      value={control.value} min={control.min} max={control.max} step={control.step} disabled={!control.canManual}
      edit={control.auto ? undefined : { value: control.value, unit: control.id === 'whiteBalance' ? 'K' : undefined, min: control.min, max: control.max, step: control.step, onChange: value => onControl(source.id, control.id, value) }}
      onChange={value => onControl(source.id, control.id, value)} />
    {control.canAuto && <label className="rec-auto"><input type="checkbox" checked={control.auto} disabled={!control.canManual}
      onChange={event => onControl(source.id, control.id, event.target.checked ? null : control.value)} /> Automatic</label>}
  </div>)}</>
}

function SourcePanel({ source, spare, visible, framing, naming, setNaming, actions }: {
  source: Source; spare: Input[]; visible: boolean; framing: Framing; naming: boolean; setNaming: (id: string | null) => void; actions: InspectorActions
}) {
  const [open, setOpen] = useState<'crop' | 'camera' | null>(null)
  const { id } = source
  const screen = isScreen(source.kind)
  const cropped = !isFull(framing.crop)
  const frame = (change: Partial<Framing>) => actions.frame(id, change)
  return <>
    <section data-menu={`source:${id}`}>
      <div className="rec-row">{screen ? <Monitor size={19} /> : <Video size={19} />}
        {naming
          ? <NameInput value={source.label} onDone={name => { if (name) actions.rename(id, name); setNaming(null) }} />
          : <strong title={source.mode ? `${source.label} · ${source.mode}` : source.label}>{source.label}</strong>}<i />
        <Menu label={`More for ${source.label}`} className="rec-icon" items={[
          { label: 'Rename', icon: <Pencil size={15} />, run: () => setNaming(id) },
          ...screen ? [] : [{ label: 'Camera settings', icon: <SlidersHorizontal size={15} />, run: () => setOpen('camera') }],
          { label: 'Reconnect', icon: <RotateCw size={15} />, run: () => actions.reconnect(id) },
          ...screen ? [] : [{ label: 'Windows camera privacy', icon: <ShieldCheck size={15} />, run: actions.privacy }],
          { label: 'Remove', icon: <Trash2 size={15} />, danger: true, run: () => actions.remove(id) },
        ]}><Ellipsis size={16} /></Menu></div>
      {screen
        ? <div className="rec-field"><span>{source.kind === 'display' ? 'Display' : 'Window'}</span>
          <button type="button" className="rec-button spread" title="Choose something else to share" onClick={() => actions.pickScreen(id)}><span>{source.device || 'Choose…'}</span><ChevronRight size={14} /></button></div>
        : <Choice label="Input" value={source.deviceId} onChange={device => actions.replace(id, device)}
          options={[{ value: source.deviceId, label: source.device }, ...spare.map(input => ({ value: input.id, label: input.name }))]} />}
      {source.width > 0 && <p className="rec-hint">{source.width} × {source.height} source</p>}
      {screen && <div className="rec-row rec-muted rec-inline">Show the pointer<i /><Switch label="Show the pointer" on={source.cursor} onChange={shown => actions.cursor(id, shown)} /></div>}
      {screen && <button type="button" className="rec-button wide" onClick={() => actions.crop(id)}><Crop size={16} /> {cropped ? 'Change the recorded area' : 'Record only an area'}</button>}
      <button type="button" className="rec-row rec-disclose" aria-expanded={open === 'crop'} onClick={() => setOpen(open === 'crop' ? null : 'crop')}>
        <Crop size={16} /> Crop & position<i /><ChevronRight size={16} /></button>
      {open === 'crop' && <div className="rec-panel">
        {!visible && <p className="rec-hint">Hidden from the recording right now.</p>}
        <div className="rec-pair">
          <button type="button" className={`rec-button${cropped ? ' on' : ''}`} onClick={() => actions.crop(id)}><Crop size={15} /> {cropped ? 'Change' : 'Region'}</button>
          <button type="button" className="rec-button" disabled={!visible} title="Make this picture fill the whole frame, behind the others" onClick={() => actions.expand(id)}><Expand size={15} /> Expand</button></div>
        <div className="rec-tabs" role="group" aria-label="Picture size">
          <button type="button" aria-pressed={!framing.fit} onClick={() => frame({ fit: false })}>Fill</button>
          <button type="button" aria-pressed={framing.fit} onClick={() => frame({ fit: true })}>Fit</button></div>
        <Slider label="Zoom" shown={`${framing.zoom.toFixed(1)}×`} value={framing.zoom} min={1} max={4} step={.05}
          edit={{ value: framing.zoom, unit: '×', decimals: 1, min: 1, max: 4, step: .1, onChange: zoom => frame({ zoom }) }}
          onChange={zoom => frame({ zoom })} onReset={() => frame({ zoom: 1 })} />
        <Slider label="Horizontal" shown={adjustmentLabel((framing.panX - .5) * 100)} value={framing.panX} min={0} max={1} step={.01}
          edit={{ value: (framing.panX - .5) * 100, unit: '%', min: -50, max: 50, step: 1, onChange: percent => frame({ panX: percent / 100 + .5 }) }}
          onChange={panX => frame({ panX })} onReset={() => frame({ panX: .5 })} />
        <Slider label="Vertical" shown={adjustmentLabel((framing.panY - .5) * 100)} value={framing.panY} min={0} max={1} step={.01}
          edit={{ value: (framing.panY - .5) * 100, unit: '%', min: -50, max: 50, step: 1, onChange: percent => frame({ panY: percent / 100 + .5 }) }}
          onChange={panY => frame({ panY })} onReset={() => frame({ panY: .5 })} />
        <div className="rec-row rec-muted rec-inline">Mirror<i /><Switch label="Mirror" on={framing.mirror} onChange={mirror => frame({ mirror })} /></div>
        <button type="button" className="rec-link" onClick={() => frame(defaultFraming(screen))}>Reset crop</button>
      </div>}
      {open === 'camera' && <div className="rec-panel"><CameraControls source={source} onControl={actions.control} />
        <button type="button" className="rec-link" onClick={() => setOpen(null)}>Close camera settings</button></div>}
    </section>
  </>
}

export function Inspector({ session, source, inputs, visible, framing, minimize, naming, setNaming, actions }: {
  session: Session; source: Source | null; inputs: Input[]; visible: boolean; framing: Framing; minimize: boolean
  naming: string | null; setNaming: (id: string | null) => void; actions: InspectorActions
}) {
  const { output, progress } = session
  const [panel, setPanel] = useState('Source')
  useEffect(() => { setPanel('Source') }, [source?.id])
  useEffect(() => { if (naming && naming === source?.id) setPanel('Source') }, [naming, source?.id])
  const tabs = source?.kind === 'camera' ? ['Source', 'Color', 'Output'] : ['Source', 'Output']
  const current = !source ? 'Output' : tabs.includes(panel) ? panel : 'Source'
  const codec = output.resolution === 4320 ? 'HEVC' : 'H.264'
  const locked = session.phase !== 'setup'
  const checked = session.encoderCheck
  const selected = locked ? progress.encoder : checked && 'Ok' in checked ? checked.Ok : null
  const encoder = selected?.split('_').at(-1)
  const device = encoder === 'nvenc' ? 'NVIDIA NVENC' : encoder === 'amf' ? 'AMD AMF' : encoder === 'qsv' ? 'Intel Quick Sync' : 'CPU'
  const scaled = session.scene.tiles.some(tile => {
    const input = session.sources.find(item => item.id === tile.source)
    if (!input?.width || !input.height) return false
    const w = output.resolution * (output.portrait ? 1 : 16 / 9) * tile.rect.w
    const h = output.resolution * (output.portrait ? 16 / 9 : 1) * tile.rect.h
    const scale = tile.fit ? Math.min : Math.max
    return scale(w / (input.width * tile.crop.w), h / (input.height * tile.crop.h)) * tile.zoom > 1.01
  })
  const spare = inputs.filter(input => input.kind === 'camera' && !session.sources.some(item => item.deviceId === input.id))
  return <aside className="rec-side right" aria-label="Source and recording settings">
    {source && <PanelTabs label="Inspector tools" tabs={tabs} value={current} onSelect={setPanel} />}
    {source && current === 'Color' && <Colour source={source} onLook={look => actions.look(source.id, look)} onAuto={() => actions.auto(source.id)} onControl={(control, value) => actions.control(source.id, control, value)} />}
    {source && current === 'Source' && <SourcePanel key={source.id} source={source} spare={spare} visible={visible} framing={framing} naming={naming === source.id} setNaming={setNaming} actions={actions} />}
    <section data-menu="settings" hidden={current !== 'Output'}>
      <div className="rec-row"><strong>Recording settings</strong><i />
        {locked ? <span className="rec-icon" role="img" aria-label="Locked while recording" title="Locked while recording"><Lock size={16} /></span>
          : <button type="button" className="rec-icon" aria-label="Use the recommended settings" title="Use the recommended settings" onClick={actions.recommended}><Settings2 size={16} /></button>}</div>
      <div className="rec-pair">
        <Choice label="Resolution" value={output.resolution} disabled={locked} onChange={resolution => actions.output({ resolution })}
          options={[{ value: 720 as const, label: '720p' }, { value: 1080 as const, label: '1080p' }, { value: 2160 as const, label: '4K UHD' }, { value: 4320 as const, label: '8K UHD' }]} />
        <Choice label="Frame rate" value={output.fps} disabled={locked} onChange={fps => actions.output({ fps })}
          options={[{ value: 30 as const, label: '30 fps' }, { value: 60 as const, label: '60 fps' }]} />
      </div>
      <Choice label="File format" value={output.container} disabled={locked} onChange={container => actions.output({ container })}
        options={[{ value: 'mp4' as const, label: 'MP4', detail: `${codec} + AAC` }, { value: 'mkv' as const, label: 'MKV', detail: `${codec} + AAC` }]} />
      <Choice label="Quality" value={output.quality} disabled={locked} onChange={quality => actions.output({ quality })}
        options={(['standard', 'high', 'best'] as const).map(quality => ({ value: quality, label: QUALITY_LABEL[quality], detail: `${megabits({ ...output, quality })} Mbps` }))} />
      <div className="rec-row rec-muted rec-inline">Encoder<i /><b>{selected ? device : checked ? 'Unavailable' : 'Checking GPU…'}</b></div>
      {checked && 'Err' in checked && <p className="rec-hint rec-upscale" role="alert">{checked.Err}</p>}
      {scaled && <p className="rec-hint rec-upscale">A source is being enlarged. For sharper detail, use a higher resolution input or reduce zoom.</p>}
      <div className="rec-row rec-muted rec-estimate"><HardDrive size={16} /> Estimated size <i />{hourlySize(output)}</div>
      <div className="rec-row rec-muted rec-inline" title="Windows leaves this window out when it captures a display, so what is behind it is recorded instead. Screenshots can’t see it either while a display is shared.">Hide MiniVidCut from recordings<i />
        <Switch label="Hide MiniVidCut from recordings" on={session.shield} onChange={actions.shield} /></div>
      <div className="rec-row rec-muted rec-inline" title="Minimizes when a take with a display in it starts, and comes back when it ends">Minimize for display takes<i />
        <Switch label="Minimize for display takes" on={minimize} onChange={actions.minimize} /></div>
    </section>
  </aside>
}

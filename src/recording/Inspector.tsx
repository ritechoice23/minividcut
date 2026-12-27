import { useCapture } from './capabilities'
import { useEffect, useState } from 'react'
import { ChevronRight, Crop, Ellipsis, Expand, HardDrive, Lock, Monitor, Move, Pencil, RotateCw, Settings2, ShieldCheck, SlidersHorizontal, Trash2, Video } from 'lucide-react'
import { Background } from './Background'
import { cameraControls, CameraSettings, Colour } from './Colour'
import { canPan, defaultFraming, framingSlack, isFull, turnBy, type Framing, type Slack } from './layout'
import { Choice, Menu, PanelTabs, NameInput, Slider, Switch } from './parts'
import { adjustmentLabel, hourlySize, megabits, QUALITY_LABEL, type SavedLook } from './studio'
import type { Cutout } from './cutout'
import { isScreen, type Input, type Look, type Output, type Session, type Source, type Turn } from './types'

export type InspectorActions = {
  replace: (id: string, device: string) => void; pickScreen: (id: string) => void; reconnect: (id: string) => void
  remove: (id: string) => void; rename: (id: string, label: string) => void; look: (id: string, look: Look) => void
  cutout: (id: string, cutout: Cutout) => void; turn: (id: string, turn: Turn) => void
  /** An empty value means automatic. */
  control: (id: string, control: string, value: number | null) => void
  cursor: (id: string, shown: boolean) => void; frame: (id: string, change: Partial<Framing>) => void
  crop: (id: string) => void; expand: (id: string) => void; auto: (id: string) => void; shield: (on: boolean) => void; minimize: (on: boolean) => void
  output: (change: Partial<Output>) => void; recommended: () => void; privacy: () => void
  saved: SavedLook[]; saveLook: (label: string, look: Look) => void; deleteLook: (id: string) => void
}

function SourcePanel({ source, spare, visible, framing, slack, naming, setNaming, showCamera, actions }: {
  source: Source; spare: Input[]; visible: boolean; framing: Framing; slack: Slack
  naming: boolean; setNaming: (id: string | null) => void; /** Left out when the camera has nothing of its own to set. */
  showCamera?: () => void; actions: InspectorActions
}) {
  const capture = useCapture()!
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
        <Menu label={`More for ${source.label}`} className="ui-icon" items={[
          { label: 'Rename', icon: <Pencil size={15} />, run: () => setNaming(id) },
          ...showCamera ? [{ label: 'Camera settings', icon: <SlidersHorizontal size={15} />, run: showCamera }] : [],
          { label: 'Reconnect', icon: <RotateCw size={15} />, run: () => actions.reconnect(id) },
          ...source.kind !== 'camera' || !capture.privacySettings ? [] : [{ label: 'Camera privacy settings', icon: <ShieldCheck size={15} />, run: actions.privacy }],
          { label: 'Remove', icon: <Trash2 size={15} />, danger: true, run: () => actions.remove(id) },
        ]}><Ellipsis size={16} /></Menu></div>
      {screen
        ? <div className="ui-field"><span>{source.kind === 'display' ? 'Display' : 'Window'}</span>
          <button type="button" className="ui-button spread" title="Choose something else to share" onClick={() => actions.pickScreen(id)}><span>{source.device || 'Choose…'}</span><ChevronRight size={14} /></button></div>
        : source.kind === 'phone'
          ? <p className="rec-hint">{source.failure?.message ?? (source.strained
            ? 'The phone is working hard. Lower the size or the frame rate if the picture softens.'
            : 'The preview waits for phone video to keep sound in sync. Headphones stay live.')}</p>
        : <Choice label="Input" value={source.deviceId} onChange={device => actions.replace(id, device)}
          options={[{ value: source.deviceId, label: source.device }, ...spare.map(input => ({ value: input.id, label: input.name }))]} />}
      {source.kind === 'phone' && visible && source.status === 'live' && Math.min(source.width, source.height) < 720 && source.width > 0 && <p className="rec-hint">The phone is sending a small picture. It records fine, only softer. Choose a larger size under Quality on the phone if it has one.</p>}
      {source.kind === 'phone' && !source.failure && <p className="rec-hint">To record the phone’s sound, tap <b>Unmute mic</b> on the phone. It then appears in the Audio tab.</p>}
      {source.width > 0 && <p className="rec-hint">{source.width} × {source.height} source</p>}
      {screen && capture.screenControls && <div className="rec-row rec-muted rec-inline">Show the pointer<i /><Switch label="Show the pointer" on={source.cursor} onChange={shown => actions.cursor(id, shown)} /></div>}
      <div className="rec-row rec-head"><Crop size={16} /> Crop & position<i />
        <button type="button" className="ui-link" title="Put the crop, zoom, position and mirror back" onClick={() => frame(defaultFraming(screen))}>Reset</button></div>
      <div className="rec-panel">
        {!visible && <p className="rec-hint">Hidden from the recording right now.</p>}
        <div className="rec-pair">
          <button type="button" className={`ui-button${cropped ? ' on' : ''}`} title={screen ? 'Record only part of this screen' : 'Record only part of this camera'} onClick={() => actions.crop(id)}>
            <Crop size={15} /> {cropped ? 'Change' : screen ? 'Area' : 'Region'}</button>
          <button type="button" className="ui-button" disabled={!visible} title="Make this picture fill the whole frame, behind the others" onClick={() => actions.expand(id)}><Expand size={15} /> Expand</button></div>
        <div className="ui-tabs" role="group" aria-label="Picture size">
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
        <div className="ui-field"><span>Rotate</span>
          <div className="ui-tabs" role="group" aria-label="Rotate the picture">
            {([0, 90, 180, 270] as const).map(turn => <button key={turn} type="button" aria-pressed={turnBy(source.turn, 0) === turn}
              title={turn ? `Turn the picture ${turn}° clockwise` : 'As the camera sends it'} onClick={() => actions.turn(id, turn)}>{turn}°</button>)}</div></div>
        {canPan(slack)
          ? <p className="rec-hint"><Move size={13} /> Drag the picture in the preview to place it, or use the arrow keys.</p>
          : <p className="rec-hint">Zoom in, or choose Fill, to have something to place.</p>}
        <div className="rec-row rec-muted rec-inline">Mirror<i /><Switch label="Mirror" on={framing.mirror} onChange={mirror => frame({ mirror })} /></div>
      </div>
    </section>
  </>
}

export function Inspector({ session, source, inputs, visible, framing, minimize, naming, setNaming, actions }: {
  session: Session; source: Source | null; inputs: Input[]; visible: boolean; framing: Framing; minimize: boolean
  naming: string | null; setNaming: (id: string | null) => void; actions: InspectorActions
}) {
  const capture = useCapture()!
  const { output, progress } = session
  const [panel, setPanel] = useState('Source')
  useEffect(() => { setPanel('Source') }, [source?.id])
  useEffect(() => { if (naming && naming === source?.id) setPanel('Source') }, [naming, source?.id])
  const ownControls = !!source && !isScreen(source.kind) && cameraControls(source).length > 0
  const tabs = source?.kind === 'camera' || source?.kind === 'phone' ? ['Source', 'Color', ...ownControls ? ['Camera'] : [], 'Background', 'Output'] : ['Source', 'Output']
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
  const tile = session.scene.tiles.find(item => item.source === source?.id)
  const slack = framingSlack(tile ?? { rect: { x: 0, y: 0, w: 1, h: 1 }, ...framing }, { width: source?.width ?? 0, height: source?.height ?? 0 }, output.portrait)
  return <aside className="rec-side right" aria-label="Source and recording settings">
    {source && <PanelTabs label="Inspector tools" tabs={tabs} value={current} onSelect={setPanel} />}
    {source && current === 'Color' && <Colour source={source} saved={actions.saved} onSave={actions.saveLook} onDelete={actions.deleteLook} onLook={look => actions.look(source.id, look)} onAuto={() => actions.auto(source.id)} onControl={(control, value) => actions.control(source.id, control, value)} />}
    {source && current === 'Camera' && <CameraSettings source={source} onControl={(control, value) => actions.control(source.id, control, value)} />}
    {source && current === 'Background' && <Background source={source} onCutout={cutout => actions.cutout(source.id, cutout)} onControl={(control, value) => actions.control(source.id, control, value)} />}
    {source && current === 'Source' && <SourcePanel key={source.id} source={source} spare={spare} visible={visible} framing={framing} slack={slack}
      naming={naming === source.id} setNaming={setNaming} showCamera={ownControls ? () => setPanel('Camera') : undefined} actions={actions} />}
    <section data-menu="settings" hidden={current !== 'Output'}>
      <div className="rec-row"><strong>Recording settings</strong><i />
        {locked ? <span className="ui-icon" role="img" aria-label="Locked while recording" title="Locked while recording"><Lock size={16} /></span>
          : <button type="button" className="ui-icon" aria-label="Use the recommended settings" title="Use the recommended settings" onClick={actions.recommended}><Settings2 size={16} /></button>}</div>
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
      <div className="rec-row rec-muted rec-inline" title="Keeps every microphone, and the sound your computer played, on its own track beside the finished mix, so levels can be fixed afterwards. The file is larger and some players show only the first track.">Keep each sound on its own track<i />
        <Switch label="Keep each sound on its own track" on={output.separateTracks} disabled={locked} onChange={separateTracks => actions.output({ separateTracks })} /></div>
      {output.separateTracks && <p className="rec-hint">One track for each microphone and for system audio, plus what was played out while monitoring. To continue a recording, record the same ones again.</p>}
      {capture.screenControls && <div className="rec-row rec-muted rec-inline" title="Exclude the MiniVidCut window from display capture">Hide MiniVidCut from recordings<i />
        <Switch label="Hide MiniVidCut from recordings" on={session.shield} onChange={actions.shield} /></div>}
      {capture.globalKeys && <div className="rec-row rec-muted rec-inline" title="Minimizes when a take with a display in it starts, and comes back when it ends">Minimize for display takes<i />
        <Switch label="Minimize for display takes" on={minimize} onChange={actions.minimize} /></div>}
    </section>
  </aside>
}

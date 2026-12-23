import { useEffect, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { ArrowDownToLine, ImagePlus, LoaderCircle, Lock, Trash2, TriangleAlert, Video } from 'lucide-react'
import { Choice, Slider, Switch } from './parts'
import { automatic, ModelPicker } from './ModelPicker'
import { cutoutApi, hex, megabytes, NO_CUTOUT, rgb, useCutoutModels, type Backdrop, type Cutout, type CutoutMode, type Library } from './cutout'
import type { Source } from './types'

const KINDS: { value: Backdrop['kind']; label: string }[] = [
  { value: 'blur', label: 'Blur' }, { value: 'colour', label: 'Colour' }, { value: 'image', label: 'Image' }, { value: 'video', label: 'Video' },
]
const PRESET_COLOURS: [number, number, number][] = [[24, 24, 27], [245, 245, 244], [37, 99, 235], [22, 163, 74], [234, 88, 12], [147, 51, 234]]
const IMAGES = ['png', 'jpg', 'jpeg', 'webp', 'bmp']
const VIDEOS = ['mp4', 'mov', 'mkv', 'webm', 'm4v']

const sameColour = (a: number[], b: number[]) => a.every((part, at) => part === b[at])

/**
 * Takes the person out of the camera's picture and puts them in front of something else.
 * Everything runs on this computer; the only download is the model, once.
 */
export function Background({ source, onCutout, onControl }: {
  source: Source; onCutout: (cutout: Cutout) => void; onControl: (control: string, value: number | null) => void
}) {
  const cutout = source.cutout ?? NO_CUTOUT
  const status = source.cutoutStatus
  const models = useCutoutModels()
  const { overview, progress, problem } = models
  const [picking, setPicking] = useState(false)
  const [library, setLibrary] = useState<Library[]>([])
  const [trouble, setTrouble] = useState('')
  useEffect(() => { void cutoutApi.backdrops().then(setLibrary).catch(() => {}) }, [])

  const change = (next: Partial<Cutout>) => onCutout({ ...cutout, ...next })
  const chosen = cutout.model || automatic(overview)
  const ready = overview?.models.some(model => model.installed && (!cutout.model || model.id === cutout.model)) ?? false
  const needsModel = cutout.mode === 'ai' && overview !== null && !ready
  const exposure = source.controls.find(control => control.id === 'exposure')
  const keyed = cutout.mode === 'key'
  const backdropOn = cutout.mode !== 'off'
  const items = library.filter(item => item.video === (cutout.backdrop.kind === 'video'))
  const selectedId = cutout.backdrop.kind === 'image' || cutout.backdrop.kind === 'video' ? cutout.backdrop.id : ''

  const setMode = (mode: CutoutMode) => change({ mode })
  const setKind = (kind: Backdrop['kind']) => {
    const backdrop: Backdrop = kind === 'blur' ? { kind, amount: .6 } : kind === 'colour' ? { kind, colour: PRESET_COLOURS[0] }
      : { kind, id: library.find(item => item.video === (kind === 'video'))?.id ?? '' }
    change({ backdrop })
  }
  const add = async () => {
    const video = cutout.backdrop.kind === 'video'
    const path = await open({ multiple: false, filters: [{ name: video ? 'Videos' : 'Pictures', extensions: video ? VIDEOS : IMAGES }] })
    if (typeof path !== 'string') return
    setTrouble('')
    try {
      const item = await cutoutApi.addBackdrop(path)
      setLibrary(items => [...items.filter(other => other.id !== item.id), item])
      change({ backdrop: { kind: item.video ? 'video' : 'image', id: item.id } })
    } catch (error) { setTrouble(typeof error === 'string' ? error : 'Couldn’t add that file.') }
  }
  const drop = async (item: Library) => {
    try {
      await cutoutApi.removeBackdrop(item.id)
      setLibrary(items => items.filter(other => other.id !== item.id))
      if (selectedId === item.id) change({ backdrop: { kind: 'blur', amount: .6 } })
    } catch { setTrouble('Couldn’t remove that background.') }
  }

  const stateText = !backdropOn || !status ? '' : status.state === 'starting' ? 'Getting ready…' : status.state === 'slow' ? status.message
    : status.state === 'failed' ? status.message : status.state === 'missing' ? 'Download the model to start.' : ''
  const detail = status?.state === 'ready' ? `${status.onCard ? 'Graphics card' : 'Processor'} · ${Math.round(status.ms)} ms · ${status.rate} a second` : ''

  return <section className="rec-background" aria-label="Background">
    <div className="rec-row"><strong>Background</strong><i />
      {status?.state === 'starting' && backdropOn && <LoaderCircle size={15} className="spin" aria-label="Getting ready" />}</div>
    <Choice label="Remove the background" value={cutout.mode} onChange={setMode}
      options={[{ value: 'off', label: 'Off' }, { value: 'ai', label: 'Smart (AI)', detail: 'Finds the person, any wall' }, { value: 'key', label: 'Colour key', detail: 'For a plain green or coloured wall' }]} />
    {!overview?.supported && overview && cutout.mode === 'ai' && <p className="rec-hint" role="alert"><TriangleAlert size={13} />The smart mode isn’t available on this computer yet. Colour key still works.</p>}

    {needsModel && <div className="rec-callout">
      <b>Download a model</b>
      <small>The model runs on this PC, nothing is uploaded. {overview && megabytes((overview.models.find(model => model.id === chosen || model.id === overview.recommended)?.bytes ?? 0) + (overview.runtimeInstalled ? 0 : overview.runtimeBytes))} once.</small>
      {progress ? <div role="status"><span className="thin-bar"><i style={{ width: `${progress.percent ?? 0}%` }} /></span><small>{progress.text}</small>
        <button type="button" className="ui-button" onClick={models.cancel}>Cancel</button></div>
        : <div className="rec-pair">
          <button type="button" className="ui-button on" onClick={() => void models.install(cutout.model || overview!.chosen || overview!.recommended)}><ArrowDownToLine size={14} /> Download</button>
          <button type="button" className="ui-button" onClick={() => setPicking(true)}>Compare models</button></div>}
      {problem && <small role="alert">{problem}</small>}
    </div>}

    {keyed && <>
      <div className="rec-head">Wall colour</div>
      <div className="rec-swatches" role="group" aria-label="Wall colour">
        {[[0, 177, 64], [0, 71, 187], [250, 204, 21], ...PRESET_COLOURS.slice(1, 3)].map(colour => <button key={colour.join()} type="button" className={`rec-swatch${sameColour(colour, cutout.key) ? ' on' : ''}`}
          style={{ background: hex(colour) }} aria-label={`Use ${hex(colour)}`} aria-pressed={sameColour(colour, cutout.key)} onClick={() => change({ key: colour as [number, number, number] })} />)}
        <label className="rec-swatch custom" title="Choose another colour"><input type="color" value={hex(cutout.key)} onChange={event => change({ key: rgb(event.target.value) })} aria-label="Choose another wall colour" /></label>
      </div>
      <Slider label="How much of it to remove" shown={`${Math.round(cutout.tolerance * 100)}%`} value={cutout.tolerance} min={0} max={1} step={.01}
        onChange={tolerance => change({ tolerance })} onReset={() => change({ tolerance: NO_CUTOUT.tolerance })} />
    </>}

    {backdropOn && <>
      <div className="rec-head">Put them in front of</div>
      <div className="ui-tabs" role="group" aria-label="Background kind">
        {KINDS.map(kind => <button key={kind.value} type="button" aria-pressed={cutout.backdrop.kind === kind.value} onClick={() => setKind(kind.value)}>{kind.label}</button>)}
      </div>
      {cutout.backdrop.kind === 'blur' && <Slider label="Blur" shown={`${Math.round(cutout.backdrop.amount * 100)}%`} value={cutout.backdrop.amount} min={0} max={1} step={.01}
        onChange={amount => change({ backdrop: { kind: 'blur', amount } })} />}
      {cutout.backdrop.kind === 'colour' && <div className="rec-swatches" role="group" aria-label="Background colour">
        {PRESET_COLOURS.map(colour => <button key={colour.join()} type="button" className={`rec-swatch${cutout.backdrop.kind === 'colour' && sameColour(colour, cutout.backdrop.colour) ? ' on' : ''}`}
          style={{ background: hex(colour) }} aria-label={`Use ${hex(colour)}`} onClick={() => change({ backdrop: { kind: 'colour', colour } })} />)}
        <label className="rec-swatch custom" title="Choose another colour"><input type="color" value={hex(cutout.backdrop.colour)} onChange={event => change({ backdrop: { kind: 'colour', colour: rgb(event.target.value) } })} aria-label="Choose another background colour" /></label>
      </div>}
      {(cutout.backdrop.kind === 'image' || cutout.backdrop.kind === 'video') && <>
        <ul className="rec-backdrops" aria-label={cutout.backdrop.kind === 'video' ? 'Videos' : 'Pictures'}>
          {items.map(item => <li key={item.id}>
            <button type="button" className={`rec-backdrop${selectedId === item.id ? ' on' : ''}`} aria-pressed={selectedId === item.id} title={item.name}
              onClick={() => change({ backdrop: { kind: item.video ? 'video' : 'image', id: item.id } as Backdrop })}>
              <img src={item.thumbnail} alt={item.name} />{item.video && <Video size={13} aria-hidden="true" />}</button>
            <button type="button" className="ui-icon" aria-label={`Remove ${item.name}`} title="Remove from the list" onClick={() => void drop(item)}><Trash2 size={13} /></button>
          </li>)}
          <li><button type="button" className="rec-backdrop add" onClick={() => void add()} aria-label={cutout.backdrop.kind === 'video' ? 'Add a video' : 'Add a picture'}><ImagePlus size={18} /></button></li>
        </ul>
        {!items.length && <p className="rec-hint">{cutout.backdrop.kind === 'video' ? 'Add a short video. It plays on a loop, without sound.' : 'Add a picture of a room, a curtain or anything you like. It is copied into MiniVidCut.'}</p>}
        {cutout.backdrop.kind === 'video' && !!items.length && <p className="rec-hint">Plays on a loop, without sound. A short clip at 1080p or less runs best.</p>}
      </>}
      {trouble && <p className="rec-hint" role="alert"><TriangleAlert size={13} />{trouble}</p>}

      <div className="rec-head">Edge</div>
      <Slider label="Outline" shown={cutout.edge === 0 ? 'Normal' : cutout.edge < 0 ? 'Tighter' : 'Wider'} value={cutout.edge} min={-1} max={1} step={.05}
        onChange={edge => change({ edge })} onReset={() => change({ edge: 0 })} />
      <Slider label="Softness" shown={`${Math.round(cutout.softness * 100)}%`} value={cutout.softness} min={0} max={1} step={.05}
        onChange={softness => change({ softness })} onReset={() => change({ softness: NO_CUTOUT.softness })} />
      {cutout.mode === 'ai' && <Choice label="Quality" value={cutout.effort} onChange={effort => change({ effort })}
        options={[{ value: 'auto', label: 'Automatic', detail: 'Keeps the recording smooth' }, { value: 'quality', label: 'Best picture', detail: 'Uses more of this computer' }, { value: 'fast', label: 'Lightest', detail: 'For a slower computer' }]} />}
      <div className="rec-row rec-inline"><span>Show the cut-out outline</span><i /><Switch label="Show the cut-out outline" on={cutout.showMask} onChange={showMask => change({ showMask })} /></div>

      {cutout.mode === 'ai' && overview?.supported && <>
        <div className="rec-row rec-inline"><span>Model</span><i />
          <button type="button" className="ui-link" onClick={() => setPicking(true)}>{overview.models.find(model => model.id === chosen)?.name ?? 'Choose'}</button></div>
        {detail && <small className="rec-muted">{detail}</small>}
      </>}
      {stateText && <p className={`rec-hint${status?.state === 'failed' || status?.state === 'slow' ? ' warn' : ''}`} role="status"><TriangleAlert size={13} />{stateText}</p>}
      {exposure && exposure.canManual && <p className="rec-hint">
        <Lock size={13} />A steady camera makes a cleaner edge. {exposure.auto
          ? <button type="button" className="ui-link" onClick={() => onControl('exposure', exposure.value)}>Lock the exposure</button>
          : <>Exposure is locked.</>}</p>}
    </>}

    {picking && <ModelPicker models={models} value={cutout.model}
      onChoose={id => { setPicking(false); void models.choose(id).then(() => change({ model: '' })) }} onClose={() => setPicking(false)} />}
  </section>
}

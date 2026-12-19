import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { Bookmark, ChevronRight, Palette, SlidersHorizontal, Trash2, WandSparkles } from 'lucide-react'
import { Choice, NameInput, Slider } from './parts'
import { adjustmentLabel, balanceLabel, exposureLabel, LOOKS, NEUTRAL, sameLook, type SavedLook } from './studio'
import type { Control, Look, Point, Source } from './types'

const WHEELS = ['Shadows', 'Midtones', 'Highlights'] as const

const CONTROL_LABEL = { exposure: 'Camera exposure', whiteBalance: 'White balance', focus: 'Focus' } as const
const controlValue = (control: Control) => control.auto ? 'Auto' : control.id === 'whiteBalance' ? `${control.value} K` : String(control.value)

/**
 * What the camera itself offers, apart from the corrections made to the picture. White
 * balance has its own control above, so it is not repeated here.
 */
function CameraSettings({ source, onControl }: { source: Source; onControl: (control: string, value: number | null) => void }) {
  const controls = source.controls.filter(control => control.id !== 'whiteBalance')
  if (!controls.length) return <p className="rec-hint">This camera has no other settings that MiniVidCut can change.</p>
  return <>{controls.map(control => <div key={control.id}>
    <Slider label={CONTROL_LABEL[control.id]} shown={controlValue(control)} note={control.auto ? 'Auto' : undefined}
      value={control.value} min={control.min} max={control.max} step={control.step} disabled={!control.canManual}
      edit={control.auto ? undefined : { value: control.value, min: control.min, max: control.max, step: control.step, onChange: value => onControl(control.id, value) }}
      onChange={value => onControl(control.id, value)} />
    {control.canAuto && <label className="rec-auto"><input type="checkbox" checked={control.auto} disabled={!control.canManual}
      onChange={event => onControl(control.id, event.target.checked ? null : control.value)} /> Automatic</label>}
  </div>)}</>
}

/** Pushes one part of the tones towards a colour. The middle changes nothing. */
function Wheel({ label, value, onChange }: { label: string; value: Point; onChange: (value: Point) => void }) {
  const wheel = useRef<HTMLDivElement>(null)
  const set = (x: number, y: number) => {
    const length = Math.hypot(x, y)
    // A small dead zone makes neutral easy to find again.
    const scale = length < .06 ? 0 : length > 1 ? 1 / length : 1
    const round = (part: number) => Math.round(part * scale * 100) / 100
    const next: Point = [round(x), round(y)]
    onChange(Math.hypot(...next) > 1 ? [next[0] * .99, next[1] * .99] : next)
  }
  const pull = (event: PointerEvent) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const { left, top, width, height } = wheel.current!.getBoundingClientRect()
    set((event.clientX - left) / width * 2 - 1, 1 - (event.clientY - top) / height * 2)
  }
  const keys = (event: KeyboardEvent) => {
    const step = event.shiftKey ? .2 : .1
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key]
    if (!move && event.key !== 'Delete') return
    event.preventDefault()
    if (move) set(value[0] + move[0], value[1] + move[1])
    else onChange([0, 0])
  }
  return <div className="rec-wheel">
    <div ref={wheel} tabIndex={0} role="slider" aria-label={`${label} color`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.hypot(...value) * 100)}
      aria-valuetext={balanceLabel(value)} title={`${balanceLabel(value)} · Double-click to reset`}
      onPointerDown={event => { if (event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); pull(event) } }}
      onPointerMove={pull} onKeyDown={keys} onDoubleClick={() => onChange([0, 0])}>
      <span style={{ left: `${(value[0] + 1) * 50}%`, top: `${(1 - value[1]) * 50}%` }} /></div>
    <small>{label}</small>
  </div>
}

export function Colour({ source, saved, onSave, onDelete, onLook, onAuto, onControl }: {
  source: Source; saved: SavedLook[]; onSave: (label: string, look: Look) => void; onDelete: (id: string) => void; onLook: (look: Look) => void; onAuto: () => void; onControl: (control: string, value: number | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [naming, setNaming] = useState(false)
  const { look } = source
  const camera = source.controls.find(control => control.id === 'whiteBalance' && control.canManual)
  const value = (control: Control) => control.auto ? 'Auto' : `${control.value} K`
  const fixed = Boolean(camera && !camera.auto && camera.canAuto)
  const change = (part: Partial<Look>) => onLook({ ...look, ...part })
  const adjust = (label: string, key: 'brightness' | 'contrast' | 'warmth' | 'saturation' | 'tint' | 'shadows' | 'highlights', title?: string) =>
    <Slider label={label} shown={adjustmentLabel(look[key])} value={look[key]} min={-50} max={50} step={1} title={title}
      edit={{ value: look[key], min: -50, max: 50, step: 1, onChange: next => change({ [key]: next }) }}
      onChange={next => change({ [key]: next })} onReset={() => change({ [key]: 0 })} />
  const mine = saved.find(item => sameLook(item.look, look))
  const preset = LOOKS.find(item => sameLook(item.look, look))?.id ?? mine?.id ?? 'custom'
  const everything = [...LOOKS, ...saved]
  return <section className="rec-looks" data-menu={`colour:${source.id}`}>
    <div className="rec-row"><strong>Lighting & color</strong><i />
      <button type="button" className="rec-link" disabled={sameLook(look, NEUTRAL) && !fixed} onClick={() => {
        onLook(NEUTRAL)
        if (fixed) onControl('whiteBalance', null)
      }}>Reset</button></div>
    <div className="rec-look">
      <Choice label="Look" value={preset} onChange={id => { const next = everything.find(item => item.id === id); if (next) onLook(next.look) }}
        options={[...LOOKS.map(item => ({ value: item.id, label: item.label })), ...saved.map(item => ({ value: item.id, label: `★ ${item.label}` })), ...preset === 'custom' ? [{ value: 'custom', label: 'Custom' }] : []]} />
      {mine
        ? <button type="button" className="rec-button" title={`Delete your look “${mine.label}”`} aria-label={`Delete ${mine.label}`} onClick={() => onDelete(mine.id)}><Trash2 size={15} /></button>
        : preset === 'custom' && <button type="button" className="rec-button" title="Keep this look to use again" aria-label="Save this look" onClick={() => setNaming(true)}><Bookmark size={15} /> Save</button>}
      <button type="button" className="rec-button" title="Removes a color cast and evens out the exposure, judged from what the camera sees now" onClick={onAuto}><WandSparkles size={15} /> Auto</button>
    </div>
    {naming && <div className="rec-row rec-save-look"><NameInput value="My look" onDone={name => { setNaming(false); if (name) onSave(name, look) }} /><small>Enter to save</small></div>}
    <Slider label="Exposure" shown={exposureLabel(look.exposure)} value={look.exposure} min={-2} max={2} step={.1}
      edit={{ value: look.exposure, unit: 'EV', decimals: 1, min: -2, max: 2, step: .1, onChange: exposure => change({ exposure }) }}
      title="Adjusts the picture. The camera’s own exposure is under Camera settings." onChange={exposure => change({ exposure })} onReset={() => change({ exposure: 0 })} />
    {adjust('Brightness', 'brightness')}
    {adjust('Contrast', 'contrast')}
    {camera
      ? <Slider label="Temperature" shown={value(camera)} note={camera.auto ? 'Auto' : undefined} value={camera.value} min={camera.min} max={camera.max} step={camera.step}
        title="Sets the camera’s own white balance"
        edit={camera.auto ? undefined : { value: camera.value, unit: 'K', min: camera.min, max: camera.max, step: camera.step, onChange: next => onControl('whiteBalance', next) }}
        onChange={next => onControl('whiteBalance', next)} onReset={() => { if (camera.canAuto) onControl('whiteBalance', null) }} />
      : adjust('Temperature', 'warmth', 'Adjusts the picture. This camera has no white balance setting.')}
    {adjust('Saturation', 'saturation')}
    <button type="button" className="rec-row rec-disclose" aria-expanded={open} onClick={() => setOpen(!open)}><Palette size={16} /> Color balance<i /><ChevronRight size={16} /></button>
    {open && <div className="rec-panel">
      <div className="rec-wheels">{WHEELS.map((label, index) => <Wheel key={label} label={label} value={look.balance[index]}
        onChange={point => change({ balance: look.balance.map((old, i) => i === index ? point : old) as Look['balance'] })} />)}</div>
      {camera && adjust('Warmth', 'warmth', 'Adjusts the picture on top of the camera’s own white balance')}
      {adjust('Tint', 'tint', 'Green to the left, magenta to the right')}
      {adjust('Shadows', 'shadows', 'Brightens or darkens only the dark parts')}
      {adjust('Highlights', 'highlights', 'Brightens or darkens only the bright parts')}
    </div>}
    <button type="button" className="rec-row rec-disclose" aria-expanded={cameraOpen} onClick={() => setCameraOpen(!cameraOpen)}>
      <SlidersHorizontal size={16} /> Camera settings<i /><ChevronRight size={16} /></button>
    {cameraOpen && <div className="rec-panel"><CameraSettings source={source} onControl={onControl} /></div>}
  </section>
}

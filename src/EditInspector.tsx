import { inspectorTabs, lookOf, looks, type InspectorTab } from './edit-workspace'
import { useId, useState, type ReactNode } from 'react'
import { Choice, Slider, Toggle } from './ui/controls'
import { DiamondPlus } from 'lucide-react'
import { isTimed, isVisual, type Item } from './edit-doc'
import { SPEED_PRESETS } from './edit-retime'
import { EditCurve } from './EditCurve'
import { ALIGNS, captions, FONTS, MASK_SHAPES, WEIGHTS, position, ranges, titles, type Chroma, type Mask, type Numeric, type Props } from './edit-properties'

/** The tab stays the same from one item to the next, wherever that item has it. */
export function InspectorTabs({ item, wanted, choose, footer, children }: {
  item: Item; wanted?: InspectorTab; choose: (tab: InspectorTab) => void
  /** Stays in view below whatever the tab holds. */
  footer: (tab: InspectorTab) => ReactNode
  children: (tab: InspectorTab) => ReactNode
}) {
  const tabs = inspectorTabs(item.kind)
  const active = wanted && tabs.includes(wanted) ? wanted : tabs[0]
  const id = useId()
  return <>
    <div role="tablist" aria-label="Item properties" className="inspector-tabs">
      {tabs.map((name, index) => (
        <button type="button" role="tab" id={id + name} key={name} aria-controls={id}
          aria-selected={active === name} tabIndex={active === name ? 0 : -1}
          onClick={() => choose(name)}
          onKeyDown={event => {
            const next = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1
              : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
            if (next === null) return
            event.preventDefault()
            event.stopPropagation()
            const target = tabs[(next + tabs.length) % tabs.length]
            choose(target)
            document.getElementById(id + target)?.focus()
          }}>{name}</button>
      ))}
    </div>
    <div className="edit-fields" key={item.id + active} role="tabpanel" id={id} aria-labelledby={id + active}>
      {children(active)}
    </div>
    <div className="inspector-foot">{footer(active)}</div>
  </>
}

export function EditInspector({
  tab,
  item,
  time,
  update,
  finish,
  seek,
  look,
  hear,
  act,
}: {
  tab: InspectorTab
  item: Item
  time: number
  update: (props: Props, key?: string) => void
  finish: () => void
  seek: (time: number) => void
  /** Gives the picture another colour look. */
  look: (name: string) => void
  /** Plays a few seconds of this item's sound as an export would, with or without noise reduction. */
  hear?: (enhance: boolean) => Promise<void>
  /** Runs an editor action, so timing tools that cut the item go through the same path as the toolbar and the assistant. */
  act?: (id: string, args?: Record<string, string | number | boolean>) => boolean
}) {
  const p = item.props ?? {}
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const listen = async (enhance: boolean) => {
    if (!hear) return
    setListening(true)
    setHeard('')
    try {
      await hear(enhance)
    } catch (error) {
      setHeard(String(error))
    } finally {
      setListening(false)
    }
  }
  const at = Math.min(item.length, Math.max(0, time - item.start))
  const current = position(p, at)
  const motion = p.motion ?? []
  const keyAt = motion.find((k) => Math.abs(k.at - at) < 0.015)
  const keys = motion.filter((k) => k !== keyAt)
  const frame = (change: Partial<typeof current>) => [...keys, { ...current, ...change, ...(keyAt?.curve ? { curve: keyAt.curve } : {}) }].sort((a, b) => a.at - b.at)
  const slider = (name: Numeric, label: string, step = 1) => {
    const [min, max, def] = ranges[name]
    const animated = motion.length && Object.hasOwn(current, name)
    const value = (animated ? current[name as Exclude<keyof typeof current, 'curve'>] : (p[name] ?? def)) as number
    return (
      <Slider
        label={label}
        shown={String(+value.toFixed(2))}
        min={min}
        max={max}
        step={step}
        value={value}
        onCommit={finish}
        onChange={(next) => {
          const patch = { [name]: next }
          update(animated ? { motion: frame(patch) } : patch, item.id + name)
        }}
      />
    )
  }
  const maskBase: Mask = { shape: 'rectangle', x: 0, y: 0, size: 60, rotation: 0, feather: 0, invert: false }
  const chromaBase: Chroma = { color: '#00b140', tolerance: 30, softness: 20 }
  const maskSlider = (name: 'x' | 'y' | 'size' | 'rotation' | 'feather', label: string, min: number, max: number) => (
    <Slider label={label} shown={String(Math.round(p.mask![name]))} min={min} max={max} step={1} value={p.mask![name]} onCommit={finish}
      onChange={value => update({ mask: { ...p.mask!, [name]: value } }, item.id + 'mask' + name)} />
  )
  const chromaSlider = (name: 'tolerance' | 'softness', label: string) => (
    <Slider label={label} shown={String(Math.round(p.chroma![name]))} min={0} max={100} step={1} value={p.chroma![name]} onCommit={finish}
      onChange={value => update({ chroma: { ...p.chroma!, [name]: value } }, item.id + 'chroma' + name)} />
  )
  const choice = (name: keyof Props, label: string, options: string[]) => (
    <Choice
      label={label}
      value={String(p[name] ?? options[0])}
      options={options.map((o) => ({ value: o, label: o || 'None' }))}
      onChange={(value) => update({ [name]: value || undefined })}
    />
  )
  const check = (name: 'duck' | 'muted' | 'enhance' | 'fit' | 'reverse', label: string) => (
    <Toggle label={label} on={!!p[name]} onChange={(on) => update({ [name]: on })} />
  )
  return (
    <>
      {tab === 'Layout' && item.kind !== 'audio' && (
        <>
          {slider('scale', 'Scale %')}
          {slider('x', 'Position X')}
          {slider('y', 'Position Y')}
          {slider('rotation', 'Rotation °')}
          {slider('opacity', 'Opacity %')}
          {isVisual(item) && slider('crop', 'Crop %')}
          <Choice label="Blend" value={p.blend ?? 'source-over'} options={[{ value: 'source-over', label: 'Normal' }, { value: 'multiply', label: 'Multiply' }, { value: 'screen', label: 'Screen' }, { value: 'overlay', label: 'Overlay' }]} onChange={blend => update({ blend })} />
        </>
      )}
      {tab === 'Motion' && item.kind !== 'audio' && (
        <>
          {choice('animation', 'Animation', ['None', 'Fade', 'Rise', 'Pop'])}
          <div className="edit-actions">
            <button className="button small outline" title="Remembers the size, position, rotation and opacity here, and moves between them" onClick={() => update({ motion: keyAt ? keys : frame({}) })}>
              <DiamondPlus size={14} />
              {keyAt ? 'Remove' : 'Add'} keyframe
            </button>
            {motion.map((k) => (
              <button className="text-button" key={k.at} onClick={() => seek(item.start + k.at)}>
                {k.at.toFixed(2)}s
              </button>
            ))}
          </div>
          {!!motion.length && choice('easing', 'Easing', ['Linear', 'Smooth', 'Hold'])}
          {motion.length >= 2 && act && (() => {
            const index = Math.min(motion.length - 2, Math.max(0, motion.filter(k => k.at <= at + 1e-6).length - 1))
            const from = motion[index]
            return <div className="ui-field"><span>Motion curve from {from.at.toFixed(2)}s to {motion[index + 1].at.toFixed(2)}s</span>
              <EditCurve key={index + ':' + JSON.stringify(from.curve)} curve={from.curve} onCommit={(curve, preset) => act('set-curve', { item: item.id, at: item.start + from.at, ...(preset ? { preset } : { x1: curve![0], y1: curve![1], x2: curve![2], y2: curve![3] }) })} /></div>
          })()}
        </>
      )}
      {tab === 'Text' && item.kind === 'text' && (
        <>
          {!p.sticker && choice('title', 'Style', titles)}
          {choice('font', 'Font', FONTS)}
          {slider('size', 'Size')}
          {!p.sticker && <details open={!!(p.weight || p.align || p.italic || p.tracking || p.outline || p.boxOpacity)}>
            <summary>Typography and box</summary>
            {choice('weight', 'Weight', WEIGHTS)}
            {choice('align', 'Alignment', ALIGNS)}
            <Toggle label="Italic" on={!!p.italic} onChange={on => update({ italic: on || undefined }, item.id + 'italic')} />
            {slider('tracking', 'Letter spacing')}
            {slider('outline', 'Outline')}
            {!!p.outline && <label className="studio-choice">Outline colour<input type="color" value={p.outlineColor ?? '#000000'} onChange={e => update({ outlineColor: e.target.value }, item.id + 'outlinecolor')} /></label>}
            {slider('boxOpacity', 'Box behind text')}
            {!!p.boxOpacity && <label className="studio-choice">Box colour<input type="color" value={p.boxColor ?? '#000000'} onChange={e => update({ boxColor: e.target.value }, item.id + 'boxcolor')} /></label>}
          </details>}
          <label className="studio-choice">
            Color
            <input type="color" value={p.color ?? '#ffffff'} onChange={(e) => update({ color: e.target.value })} />
          </label>
        </>
      )}
      {tab === 'Look' && isVisual(item) && (
        <>
          <Choice label="Filter" value={lookOf(item)} options={['', ...looks].map(name => ({ value: name, label: name || 'None' }))} onChange={look} />
          {slider('intensity', 'Intensity')}
          {slider('warmth', 'Warmth')}
          {slider('contrast', 'Contrast')}
          {slider('saturation', 'Saturation')}
          {slider('brightness', 'Brightness')}
        </>
      )}
      {tab === 'Layout' && isVisual(item) && check('fit', 'Fit whole frame')}
      {tab === 'Effects' && isVisual(item) && (
        <details open={!!p.mask}>
          <summary>Mask</summary>
          <Choice label="Shape" value={p.mask?.shape ?? 'none'} options={[{ value: 'none', label: 'None' }, ...MASK_SHAPES.map(shape => ({ value: shape as string, label: shape === 'bars' ? 'Cinematic bars' : shape[0].toUpperCase() + shape.slice(1) }))]}
            onChange={shape => update({ mask: shape === 'none' ? undefined : { ...maskBase, ...p.mask, shape: shape as Mask['shape'], ...(shape === 'bars' && !p.mask ? { size: 70 } : {}) } }, item.id + 'mask')} />
          {p.mask && <>
            {maskSlider('x', 'Position X', -100, 100)}
            {maskSlider('y', 'Position Y', -100, 100)}
            {maskSlider('size', 'Size %', 5, 200)}
            {p.mask.shape !== 'bars' && maskSlider('rotation', 'Rotation °', -180, 180)}
            {maskSlider('feather', 'Soft edge', 0, 100)}
            <Toggle label="Show the outside instead" on={p.mask.invert} onChange={invert => update({ mask: { ...p.mask!, invert } }, item.id + 'mask')} />
            {p.mask.shape === 'text' && <label>Letters<input type="text" maxLength={40} value={p.mask.text ?? ''} placeholder="TEXT" onChange={event => update({ mask: { ...p.mask!, text: event.target.value || undefined } }, item.id + 'masktext')} /></label>}
          </>}
        </details>
      )}
      {tab === 'Effects' && isVisual(item) && (
        <details open={!!p.chroma}>
          <summary>Green screen</summary>
          <Toggle label="Remove a colour" on={!!p.chroma} onChange={on => update({ chroma: on ? chromaBase : undefined }, item.id + 'chroma')} />
          {p.chroma && <>
            <label className="studio-choice">Colour<input type="color" value={p.chroma.color} onChange={event => update({ chroma: { ...p.chroma!, color: event.target.value } }, item.id + 'chroma')} /></label>
            {chromaSlider('tolerance', 'Tolerance')}
            {chromaSlider('softness', 'Soft edge')}
            <p className="edit-hint">Keyed in the preview and in the export. Works best on an evenly lit green or blue screen.</p>
          </>}
        </details>
      )}
      {tab === 'Look' && item.kind === 'clip' && choice('caption', 'Caption style', captions)}
      {tab === 'Look' && item.kind === 'clip' && p.caption !== 'Off' && slider('captionSize', 'Captions %', 5)}
      {tab === 'Motion' && isVisual(item) && item.transition?.kind === 'swipe' && choice('direction', 'Swipe', ['Left', 'Right', 'Up', 'Down'])}
      {tab === 'Timing' && isTimed(item) && (
        <>
          {slider('rate', 'Speed ×', 0.05)}
          {item.kind === 'clip' && <div className="speed-presets" role="group" aria-label="Speed presets">
            {SPEED_PRESETS.map(rate => <button key={rate} type="button" className="text-button" aria-pressed={(p.rate ?? 1) === rate} onClick={() => update({ rate })}>{rate}×</button>)}
          </div>}
          {item.kind === 'clip' && !p.freeze && check('reverse', 'Play backwards')}
          {item.kind === 'clip' && act && !p.freeze && <div className="edit-actions">
            <button type="button" className="button small outline" title="Hold the picture at the playhead for a few seconds" onClick={() => act('freeze-frame', { item: item.id })}>Freeze frame here</button>
          </div>}
          {item.kind === 'clip' && p.freeze && <p className="edit-hint">A held frame: it shows one picture and has no sound.</p>}
        </>
      )}
      {tab === 'Audio' && isTimed(item) && (
        <>
          {slider('gain', 'Volume dB')}
          {slider('fadeIn', 'Fade in (s)', 0.1)}
          {slider('fadeOut', 'Fade out (s)', 0.1)}
          {check('muted', 'Mute')}
          {check('duck', 'Lower music under speech')}
          {p.duck && slider('duckLevel', 'Lowered to dB')}
          {check('enhance', 'Reduce noise on export')}
          {p.enhance && slider('noise', 'Noise reduction dB')}
          {hear && (
            <div className="edit-actions">
              <button className="button small outline" disabled={listening} onClick={() => void listen(false)}>Hear original</button>
              <button className="button small outline" disabled={listening} onClick={() => void listen(true)}>Hear with noise reduction</button>
              {heard && <small className="edit-hint" role="status">{heard}</small>}
            </div>
          )}
        </>
      )}
    </>
  )
}

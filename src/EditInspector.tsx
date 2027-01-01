import { VideoScopes } from './edits/VideoScopes'
import { VisionTools } from './edits/VisionTools'
import { itemTabs, lookOf, looks, type InspectorTab } from './edit-workspace'
import { useId, useState, type ReactNode } from 'react'
import { Choice, Slider, Toggle } from './ui/controls'
import { isTimed, isVisual, type EditDocument, type Item } from './edit-doc'
import { SPEED_PRESETS } from './edit-retime'
import { channelAt, channelsFor, putKey } from './edit-keys'
import { MotionPanel } from './edits/MotionPanel'
import { Keyed } from './edits/KeyDiamond'
import { VolumePoints } from './edits/VolumePoints'
import { ElementParts } from './edits/ElementParts'
import { graphicOf } from './edit-graphics'
import { SpeedPoints } from './edits/SpeedPoints'
import { GradePanel } from './grade/GradePanel'
import { RemoveBackground } from './edits/RemoveBackground'
import { speedText } from './edit-time'
import { titleLetters, titleLook, titleSize } from './edit-title-styles'
import { fontLabel, type OwnFont } from './styles/font-names'
import { OwnFontButton } from './styles/OwnFontButton'
import { ALIGNS, FONTS, MASK_SHAPES, WEIGHTS, ranges, titles, type Chroma, type Mask, type Numeric, type Props } from './edit-properties'

/** The tab stays the same from one item to the next, wherever that item has it. */
export function InspectorTabs({ item, wanted, choose, footer, children }: {
  item: Item; wanted?: InspectorTab; choose: (tab: InspectorTab) => void
  /** Stays in view below whatever the tab holds. */
  footer: (tab: InspectorTab) => ReactNode
  children: (tab: InspectorTab) => ReactNode
}) {
  const tabs = itemTabs(item)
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
  doc,
  tab,
  item,
  time,
  update,
  finish,
  seek,
  show, several,
  look,
  hear,
  act, onFont, apply,
}: {
  doc: EditDocument
  tab: InspectorTab
  item: Item
  time: number
  update: (props: Props, key?: string) => void
  finish: () => void
  seek: (time: number) => void
  /** Plays a part once and goes back to where the playhead was. */
  show?: (from: number, to: number) => void
  /** How many items are selected. */
  several?: number
  /** Puts a changed edit in place of this one, as one step. */
  apply?: (next: EditDocument, label: string) => void
  /** Gives the picture another colour look. */
  look: (name: string) => void
  /** Plays a few seconds of this item's sound as an export would, with or without noise reduction. */
  hear?: (enhance: boolean) => Promise<void>
  /** Adds a font file to the edit and gives it to this text. */
  onFont?: (font: OwnFont) => void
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
  const own = titleLetters(p.title)
  const at = Math.min(item.length, Math.max(0, time - item.start))
  /** Sets a property: at the playhead when it has keyframes, for the whole item otherwise. */
  const set = (name: string, value: number | string, still: Props) =>
    update(p.keys?.[name]?.length ? { keys: putKey(p.keys, name, { at, v: value }) } : still, item.id + name)
  const slider = (name: Numeric, label: string, step = 1) => {
    const [min, max] = ranges[name]
    const value = channelsFor(item).includes(name) ? channelAt(item, name, at) as number : p[name] ?? ranges[name][2]
    return <Keyed item={item} name={name} at={at} update={update}>
      <Slider label={label} shown={String(+value.toFixed(2))} min={min} max={max} step={step} value={value} onCommit={finish} onChange={next => set(name, next, { [name]: next })} />
    </Keyed>
  }
  const color = (name: 'color' | 'outlineColor' | 'boxColor', label: string) => <Keyed item={item} name={name} at={at} update={update}>
    <label className="studio-choice">{label}<input type="color" value={channelAt(item, name, at) as string} onChange={event => set(name, event.target.value, { [name]: event.target.value })} /></label>
  </Keyed>
  const maskBase: Mask = { shape: 'rectangle', x: 0, y: 0, size: 60, rotation: 0, feather: 0, invert: false }
  const chromaBase: Chroma = { color: '#00b140', tolerance: 30, softness: 20 }
  const maskSlider = (name: 'x' | 'y' | 'size' | 'rotation' | 'feather', label: string, min: number, max: number) => {
    const channel = 'mask' + name[0].toUpperCase() + name.slice(1)
    const value = channelAt(item, channel, at) as number
    return <Keyed item={item} name={channel} at={at} update={update}>
      <Slider label={label} shown={String(Math.round(value))} min={min} max={max} step={1} value={value} onCommit={finish} onChange={next => set(channel, next, { mask: { ...p.mask!, [name]: next } })} />
    </Keyed>
  }
  const chromaSlider = (name: 'tolerance' | 'softness', label: string) => (
    <Slider label={label} shown={String(Math.round(p.chroma![name]))} min={0} max={100} step={1} value={p.chroma![name]} onCommit={finish}
      onChange={value => update({ chroma: { ...p.chroma!, [name]: value } }, item.id + 'chroma' + name)} />
  )
  const choice = (name: keyof Props, label: string, options: string[], unset = options[0]) => (
    <Choice
      label={label}
      value={String(p[name] ?? unset)}
      options={options.map((o) => ({ value: o, label: o || 'None' }))}
      onChange={(value) => update({ [name]: value || undefined })}
    />
  )
  const check = (name: 'duck' | 'muted' | 'enhance' | 'studio' | 'tuck' | 'fit' | 'reverse', label: string) => (
    <Toggle label={label} on={!!p[name]} onChange={(on) => update({ [name]: on })} />
  )
  return (
    <>
      {tab === 'Layout' && item.kind !== 'audio' && (
        <>
          {(several??1)===1 && item.kind!=='layer' && <VisionTools key={item.id} doc={doc} item={item} update={update}/>}
          {slider('scale', 'Scale %')}
          {p.path ? <p className="edit-hint">Its path decides where it is. Change that under Motion, or drag it on the picture.</p> : <>{slider('x', 'Position X')}{slider('y', 'Position Y')}</>}
          {slider('rotation', 'Rotation °')}
          {slider('opacity', 'Opacity %')}
          {item.kind !== 'layer' && slider('soften', 'Blur')}
          {isVisual(item) && slider('crop', 'Crop %')}
          <Choice label="Blend" value={p.blend ?? 'source-over'} options={[{ value: 'source-over', label: 'Normal' }, { value: 'multiply', label: 'Multiply' }, { value: 'screen', label: 'Screen' }, { value: 'overlay', label: 'Overlay' }]} onChange={blend => update({ blend })} />
        </>
      )}
      {tab === 'Motion' && item.kind !== 'audio' && (
        <MotionPanel several={several} key={item.id} doc={doc} item={item} time={time} update={update} finish={finish} act={act} seek={seek} show={show} />
      )}
      {tab === 'Parts' && <><ElementParts item={item} update={update} />{!graphicOf(p.sticker)?.back && slider('size', 'Size')}</>}
      {tab === 'Text' && item.kind === 'text' && (
        <>
          {!p.sticker && choice('title', 'Style', titles)}
          <Choice label="Font" value={p.font ?? own.font} options={[...FONTS, ...(doc.fonts ?? []).map(font => font.name)].map(value => ({ value, label: fontLabel(value) }))} onChange={font => update({ font })} />
          {onFont && <OwnFontButton onFont={onFont} />}
          {titleLook(p.title).card && !p.sticker && <p className="edit-hint">{titleLook(p.title).card!.head ? 'The first line of the text stands apart from the lines under it. ' : ''}Box color sets its label and lines.</p>}
          {p.size === undefined && titleLook(p.title).card
            ? <Slider label="Size" shown={String(Math.round(titleSize(p, doc.format)))} min={ranges.size[0]} max={ranges.size[1]} step={1} value={titleSize(p, doc.format)} onCommit={finish} onChange={size => update({ size }, item.id + 'size')} />
            : slider('size', 'Size')}
          {color('color', 'Text color')}
          {!p.sticker && <fieldset><legend>Letters</legend>
            {choice('weight', 'Weight', WEIGHTS, own.weight)}
            {choice('align', 'Alignment', ALIGNS, 'Center')}
            <Toggle label="Italic" on={p.italic ?? own.italic} onChange={on => update({ italic: on === own.italic ? undefined : on }, item.id + 'italic')} />
            {slider('tracking', 'Spacing')}
          </fieldset>}
          {!p.sticker && <fieldset><legend>Outline and box</legend>
            {slider('outline', 'Outline')}
            {!!(p.outline || p.keys?.outline) && color('outlineColor', 'Outline color')}
            {slider('boxOpacity', 'Box')}
            {!!(p.boxOpacity || p.keys?.boxOpacity || titleLook(p.title).card) && color('boxColor', 'Box color')}
          </fieldset>}
        </>
      )}
      {tab === 'Colors' && isVisual(item) && (
        <>
          <Choice label="Color look" value={lookOf(item)} options={['', ...looks].map(name => ({ value: name, label: name || 'None' }))} onChange={look} />
          {slider('intensity', 'Intensity')}
          {slider('warmth', 'Warmth')}
          {slider('contrast', 'Contrast')}
          {slider('saturation', 'Saturation')}
          {slider('brightness', 'Brightness')}
          <VideoScopes/>
          <GradePanel doc={doc} item={item} update={update} finish={finish} apply={apply} />
        </>
      )}
      {tab === 'Layout' && isVisual(item) && check('fit', 'Fit whole frame')}
      {tab === 'Layout' && (doc.items.some(entry => entry.props?.behind && entry.id !== item.id) || p.tuck) && !p.behind && item.kind !== 'layer' && check('tuck', 'Stands behind the person')}
      {tab === 'Cutout' && <RemoveBackground doc={doc} item={item} update={update} finish={finish} />}
      {tab === 'Cutout' && isVisual(item) && (
        <fieldset><legend>Mask</legend>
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
        </fieldset>
      )}
      {tab === 'Cutout' && isVisual(item) && (
        <fieldset><legend>Green screen</legend>
          <Toggle label="Remove a color" on={!!p.chroma} onChange={on => update({ chroma: on ? chromaBase : undefined }, item.id + 'chroma')} />
          {p.chroma && <>
            <label className="studio-choice">Color<input type="color" value={p.chroma.color} onChange={event => update({ chroma: { ...p.chroma!, color: event.target.value } }, item.id + 'chroma')} /></label>
            {chromaSlider('tolerance', 'Tolerance')}
            {chromaSlider('softness', 'Soft edge')}
            <p className="edit-hint">Keyed in the preview and in the export. Works best on an evenly lit green or blue screen.</p>
          </>}
        </fieldset>
      )}
      {tab === 'Motion' && isVisual(item) && item.transition?.kind === 'swipe' && choice('direction', 'Swipe', ['Left', 'Right', 'Up', 'Down'])}
      {tab === 'Timing' && isTimed(item) && (
        <>
          {p.speeds ? <p className="edit-hint">Plays at {speedText(p).replaceAll('x', '×')}. Choosing one speed here replaces the changes.</p> : slider('rate', 'Speed ×', 0.05)}
          {item.kind === 'clip' && <div className="speed-presets" role="group" aria-label="Speed presets">
            {SPEED_PRESETS.map(rate => <button key={rate} type="button" className="text-button" aria-pressed={!p.speeds && (p.rate ?? 1) === rate} onClick={() => update({ rate })}>{rate}×</button>)}
          </div>}
          {item.kind === 'clip' && !p.freeze && act && <SpeedPoints item={item} time={time} act={act} seek={seek} />}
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
          <VolumePoints item={item} at={at} change={levels => update({ levels }, item.id + 'levels')} finish={finish} seek={seek} />
          {item.kind === 'audio' && act && !p.reverse && <Toggle label="Repeat to the end" on={!!item.loop} title="Plays it again and again as one item. It stops before the next sound on its track" onChange={on => act('repeat-sound', { item: item.id, on })} />}
          {slider('fadeIn', 'Fade in (s)', 0.1)}
          {slider('fadeOut', 'Fade out (s)', 0.1)}
          {check('muted', 'Mute')}
          {check('duck', 'Lower music under speech')}
          {p.duck && slider('duckLevel', 'Lowered to dB')}
          {check('enhance', 'Reduce noise on export')}
          {p.enhance && slider('noise', 'Noise reduction dB')}
          {check('studio', 'Studio voice on export')}
          {hear && (
            <div className="edit-actions">
              <button className="button small outline" disabled={listening} onClick={() => void listen(false)}>Hear original</button>
              <button className="button small outline" disabled={listening} onClick={() => void listen(true)}>{p.studio ? 'Hear as exported' : 'Hear with noise reduction'}</button>
              {heard && <small className="edit-hint" role="status">{heard}</small>}
            </div>
          )}
        </>
      )}
    </>
  )
}

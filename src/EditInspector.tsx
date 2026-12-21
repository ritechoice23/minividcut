import { useState } from 'react'
import { Choice, Slider, Toggle } from './ui/controls'
import { DiamondPlus, RotateCcw } from 'lucide-react'
import { isTimed, isVisual, type Item } from './edit-doc'
import { captions, filters, position, ranges, titles, type Numeric, type Props } from './edit-properties'

export function EditInspector({
  item,
  time,
  update,
  finish,
  seek,
  reset,
  hear,
}: {
  item: Item
  time: number
  update: (props: Props, key?: string) => void
  finish: () => void
  seek: (time: number) => void
  reset: () => void
  /** Plays a few seconds of this item's sound as an export would, with or without noise reduction. */
  hear?: (enhance: boolean) => Promise<void>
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
  const frame = (change: Partial<typeof current>) => [...keys, { ...current, ...change }].sort((a, b) => a.at - b.at)
  const slider = (name: Numeric, label: string, step = 1) => {
    const [min, max, def] = ranges[name]
    const animated = motion.length && Object.hasOwn(current, name)
    const value = animated ? current[name as keyof typeof current] : (p[name] ?? def)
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
  const choice = (name: keyof Props, label: string, options: string[]) => (
    <Choice
      label={label}
      value={String(p[name] ?? options[0])}
      options={options.map((o) => ({ value: o, label: o || 'None' }))}
      onChange={(value) => update({ [name]: value || undefined })}
    />
  )
  const check = (name: 'duck' | 'muted' | 'enhance' | 'fit', label: string) => (
    <Toggle label={label} on={!!p[name]} onChange={(on) => update({ [name]: on })} />
  )
  return (
    <>
      <button className="text-button" onClick={reset}>
        <RotateCcw size={13} /> Reset adjustments
      </button>
      {item.kind !== 'audio' && (
        <details open>
          <summary>Transform</summary>
          {slider('scale', 'Scale %')}
          {slider('x', 'Position X')}
          {slider('y', 'Position Y')}
          {slider('rotation', 'Rotation °')}
          {slider('opacity', 'Opacity %')}
          {isVisual(item) && slider('crop', 'Crop %')}
          {choice('blend', 'Blend', ['source-over', 'multiply', 'screen', 'overlay'])}
          {choice('animation', 'Animation', ['None', 'Fade', 'Rise', 'Pop'])}
          <div className="edit-actions">
            <button className="button small outline" onClick={() => update({ motion: keyAt ? keys : frame({}) })}>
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
        </details>
      )}
      {item.kind === 'text' && (
        <>
          {!p.sticker && choice('title', 'Style', titles)}
          {choice('font', 'Font', ['Arial', 'Georgia', 'Open Sans', 'Consolas'])}
          {slider('size', 'Size')}
          <label className="studio-choice">
            Color
            <input type="color" value={p.color ?? '#ffffff'} onChange={(e) => update({ color: e.target.value })} />
          </label>
        </>
      )}
      {isVisual(item) && (
        <details open={!!p.filter}>
          <summary>Color and effects</summary>
          {choice('filter', 'Filter', ['', ...Object.keys(filters)])}
          {slider('intensity', 'Intensity')}
          {slider('warmth', 'Warmth')}
          {slider('contrast', 'Contrast')}
          {slider('saturation', 'Saturation')}
          {slider('brightness', 'Brightness')}
        </details>
      )}
      {isVisual(item) && check('fit', 'Fit whole frame')}
      {item.kind === 'clip' && choice('caption', 'Captions', captions)}
      {isVisual(item) && item.transition?.kind === 'swipe' && choice('direction', 'Swipe', ['Left', 'Right', 'Up', 'Down'])}
      {isTimed(item) && (
        <details open={item.kind === 'audio'}>
          <summary>Audio and speed</summary>
          {slider('gain', 'Volume dB')}
          {slider('fadeIn', 'Fade in (s)', 0.1)}
          {slider('fadeOut', 'Fade out (s)', 0.1)}
          {slider('rate', 'Speed ×', 0.05)}
          {check('muted', 'Mute')}
          {check('duck', 'Lower music under speech')}
          {p.duck && slider('duckLevel', 'Lowered to dB')}
          {check('enhance', 'Reduce noise on export')}
          {hear && (
            <div className="edit-actions">
              <button className="button small outline" disabled={listening} onClick={() => void listen(false)}>Hear original</button>
              <button className="button small outline" disabled={listening} onClick={() => void listen(true)}>Hear with noise reduction</button>
              {heard && <small className="edit-hint" role="status">{heard}</small>}
            </div>
          )}
        </details>
      )}
    </>
  )
}

import { useState } from 'react'
import { Copy, RotateCcw, X } from 'lucide-react'
import type { Clip } from './clip'
import { clipColorCss, COLOR_ADJUSTMENTS, COLOR_LOOKS, readColor, type ClipColor } from './clip-color'
import { ranges } from './edit-properties'
import { Segmented, Slider } from './ui/controls'
import './clip-color.css'

const LOOKS = ['', ...Object.keys(COLOR_LOOKS)]
const SLIDERS = [...COLOR_ADJUSTMENTS, 'intensity'] as const

/** Colour for the selected clip or for every clip: the looks from Edits, then sliders to make your own. */
export function ClipColorPanel({ clips, selected, name, frame, disabled, onChange, onClose }: {
  clips: readonly Clip[]; selected?: Clip; name?: string; /** A still of the clip for the samples. */ frame?: string; disabled: boolean
  /** `typing` names the slider being dragged, so one drag is one undo step. */
  onChange: (color: ClipColor | undefined, all: boolean, typing?: string) => void
  onClose: () => void
}) {
  const [scope, setScope] = useState<'clip' | 'all'>('clip')
  const all = scope === 'all' || !selected
  const shown = selected ?? clips[0]
  const color = readColor(shown?.color) ?? {}
  const off = disabled || !clips.length
  const saved = JSON.stringify(readColor(shown?.color))
  const matching = clips.every(clip => JSON.stringify(readColor(clip.color)) === saved)
  return <section className="sheet right color-sheet" id="color-panel" aria-labelledby="color-title" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose() }
  }}>
    <header className="sheet-head">
      <div><h2 id="color-title" className="display-title">Color</h2>
        <p>{!clips.length ? 'Add a clip to color it' : all ? `For all ${clips.length} clips` : `For “${name}”`}</p></div>
      <button className="icon-button compact" aria-label="Close color" onClick={onClose}><X size={16} /></button>
    </header>
    <div className="sheet-body">
      {selected && clips.length > 1 && <Segmented label="Color applies to" wide value={scope} onChange={setScope}
        options={[{ value: 'clip', label: 'This clip' }, { value: 'all', label: 'All clips' }]} />}
      <div className="color-looks" role="group" aria-label="Color looks">{LOOKS.map(look =>
        <button key={look} type="button" className="color-look" aria-pressed={(color.look ?? '') === look} disabled={off}
          onClick={() => onChange({ ...color, look, intensity: undefined }, all)}>
          <span style={{ filter: clipColorCss({ color: { look } }) }}>{frame && <img src={frame} alt="" />}</span>
          <small>{look || 'None'}</small>
        </button>)}</div>
      <div className="color-sliders" role="group" aria-label="Custom color">{SLIDERS.map(key => {
        const [min, max, normal] = ranges[key]
        const set = (value: number) => onChange({ ...color, [key]: value }, all, `color-${key}`)
        const value = color[key] ?? normal
        return <Slider key={key} label={key === 'intensity' ? 'Look strength' : key[0].toUpperCase() + key.slice(1)} shown={String(Math.round(value))}
          title={key === 'intensity' && !color.look ? 'Choose a look first' : 'Double-click to reset'} min={min} max={max} step={1} value={value}
          disabled={off || (key === 'intensity' && !color.look)} onChange={set} onReset={() => set(normal)} />
      })}</div>
      <div className="color-actions">
        <button type="button" className="button outline small" disabled={off || (all ? clips.every(clip => !readColor(clip.color)) : !saved)}
          onClick={() => onChange(undefined, all)}><RotateCcw size={13} /> Reset{all && clips.length > 1 ? ' all' : ''}</button>
        {!all && clips.length > 1 && <button type="button" className="button outline small" disabled={off || matching}
          onClick={() => onChange(color, true)}><Copy size={13} /> Apply to all clips</button>}
      </div>
    </div>
  </section>
}

import { Choice } from './ui/controls'
import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Copy, Image as ImageIcon, Layers, Square, Trash2, Type, X } from 'lucide-react'
import { DESIGN_IMAGE_ACCEPT } from './design-assets'
import { DESIGN_MAX_LAYERS, DESIGN_POSITIONS, designLayerName, designPosition, moveDesignLayer, setDesignPosition } from './design-layers'
import type { DesignImage, DesignLayer, DesignPosition } from './design-layers'
import { PercentInput } from './PercentInput'
import { TEXT_FONTS, TEXT_MAX_CHARS, TEXT_MAX_SIZE, TEXT_MIN_SIZE } from './text-overlay'
import type { TextFont } from './text-overlay'

export type DesignEntry = {
  layer: DesignLayer
  scope: 'shared' | 'local'
}

export type ProjectLayerEntry = DesignEntry & { key: string; clipId: number | null; label: string }

type Props = {
  open: boolean
  disabled: boolean
  shared: boolean
  localLabel: string
  layers: DesignEntry[]
  projectEntries: ProjectLayerEntry[]
  selectedId: string | null
  missing: ReadonlySet<string>
  onClose: () => void
  onScope: () => void
  onSelect: (id: string | null) => void
  onJump: (entry: ProjectLayerEntry) => void
  onAdd: (kind: 'text' | 'shape') => string | undefined
  onImport: (file: File, replacing?: DesignImage) => Promise<void>
  onChange: (entry: DesignEntry, next: DesignLayer) => void
  onRemove: (entry: DesignEntry) => void
  onReorder: (entry: DesignEntry, offset: -1 | 1) => void
  onCopyText: (entry: DesignEntry) => void
  onShare: (entry: DesignEntry) => void
  hasClips: boolean
}

function LayerIcon({ kind }: { kind: DesignLayer['kind'] }) {
  if (kind === 'text') return <Type size={15} />
  if (kind === 'image') return <ImageIcon size={15} />
  return <Square size={15} />
}

export function DesignMenu({
  open, disabled, shared, localLabel, layers, projectEntries, selectedId, missing,
  onClose, onScope, onSelect, onJump, onAdd, onImport, onChange, onRemove, onReorder, onCopyText, onShare, hasClips,
}: Props) {
  const scroll = useRef<HTMLDivElement>(null)
  const expanded = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const importRequest = useRef<((file: File) => Promise<void>) | null>(null)
  const focusText = useRef('')
  const [overview, setOverview] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const targetCount = layers.filter(entry => (entry.scope === 'shared') === shared).length
  const canAdd = !disabled && !pending && targetCount < DESIGN_MAX_LAYERS

  useLayoutEffect(() => {
    if (!open || overview || !expanded.current || !scroll.current) return
    const content = expanded.current.getBoundingClientRect()
    const viewport = scroll.current.getBoundingClientRect()
    if (content.top < viewport.top || content.height >= viewport.height) {
      scroll.current.scrollTop += content.top - viewport.top
    } else if (content.bottom > viewport.bottom) {
      scroll.current.scrollTop += content.bottom - viewport.bottom
    }
    if (focusText.current && focusText.current === selectedId) {
      expanded.current.querySelector('textarea')?.focus({ preventScroll: true })
      focusText.current = ''
    }
  }, [open, overview, selectedId])

  function chooseImage(replacing?: DesignImage) {
    if (!picker.current) return
    importRequest.current = file => onImport(file, replacing)
    picker.current.click()
  }

  return <section id="design-panel" className="editor-media-panel panel design-panel" hidden={!open}
    aria-labelledby="design-panel-title" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
      else if (!event.ctrlKey && !event.metaKey) event.stopPropagation()
    }}>
    <header className="caption-style-heading">
      <h2 id="design-panel-title">Design</h2>
      <button type="button" className="icon-button compact" aria-label="Close Design" onClick={onClose}><X size={16} /></button>
    </header>
    <div className="design-toolbar">
      <div className="design-scope">
        <span aria-live="polite">Add to <strong>{shared ? 'All clips' : localLabel}</strong></span>
        <button type="button" className="button outline small" aria-pressed={shared} disabled={disabled}
          title="New layers go on every clip. This doesn’t change layers you already added: open one and use Apply to all clips." onClick={onScope}><Layers size={14} /> Apply to all</button>
      </div>
      <div className="design-tools" aria-label="Add design layer">
        <button type="button" className="button outline" disabled={!canAdd} onClick={() => {
          focusText.current = onAdd('text') ?? ''
          setOverview(false)
        }}><Type size={17} /> Text</button>
        <button type="button" className="button outline" disabled={!canAdd} onClick={() => chooseImage()}>
          <ImageIcon size={17} /> Image
        </button>
        <button type="button" className="button outline" disabled={!canAdd} onClick={() => {
          onAdd('shape')
          setOverview(false)
        }}><Square size={17} /> Shape</button>
      </div>
      <input ref={picker} aria-label="Choose design image" type="file" accept={DESIGN_IMAGE_ACCEPT} hidden onChange={event => {
        const file = event.currentTarget.files?.[0]
        const request = importRequest.current
        event.currentTarget.value = ''
        importRequest.current = null
        if (!file || !request) return
        setError('')
        setPending(true)
        void request(file).then(() => setOverview(false), reason => {
          setError(reason instanceof Error ? reason.message : String(reason))
        }).finally(() => setPending(false))
      }} />
      {pending && <small role="status">Importing image…</small>}
      {error && <small role="alert">{error}</small>}
      {targetCount >= DESIGN_MAX_LAYERS && <small>Layer limit reached for {shared ? 'all clips' : localLabel.toLowerCase()}.</small>}
    </div>
    <div className="design-list-heading">
      <h3>{overview ? 'All layers' : 'Layers'} <small>{overview ? projectEntries.length : layers.length}</small></h3>
      <button type="button" className="button ghost small" onClick={() => setOverview(!overview)}>
        {overview ? 'Back to layers' : 'Browse all'}
      </button>
    </div>
    <div ref={scroll} className="design-scroll">
      {overview ? projectEntries.map(entry => <button key={entry.key} type="button" className="design-layer-toggle"
        onClick={() => { onJump(entry); setOverview(false) }}>
        <LayerIcon kind={entry.layer.kind} />
        <span className="design-layer-name">{designLayerName(entry.layer)}</span>
        <small className="design-chip">{entry.label}</small>
      </button>) : layers.map((entry, index) => {
        const { layer, scope } = entry
        const selected = selectedId === layer.id
        const name = designLayerName(layer)
        const unavailable = layer.kind === 'image' && missing.has(layer.assetId)
        return <div key={`${scope}:${layer.id}`} ref={selected ? expanded : undefined}
          className={`design-layer${selected ? ' expanded' : ''}`}>
          <button className="design-layer-toggle" type="button" aria-expanded={selected} title={name}
            onClick={() => onSelect(selected ? null : layer.id)}>
            <LayerIcon kind={layer.kind} />
            <span className="design-layer-name">{name}</span>
            {unavailable && <small className="design-warning">Missing</small>}
            <small className="design-chip">{scope === 'shared' ? 'All clips' : localLabel}</small>
            <ChevronDown size={13} />
          </button>
          {selected && <div className="design-properties">
            {scope === 'shared' && <small>Edits update every clip.</small>}
            {scope === 'local' && <button type="button" className="button outline small" disabled={disabled || pending}
              title="Show this layer on every clip. Later edits to it update them all." onClick={() => onShare(entry)}><Layers size={14} /> Apply to all clips</button>}
            <LayerProperties layer={layer} disabled={disabled || pending} onChange={next => onChange(entry, next)}
              onReplace={() => { if (layer.kind === 'image') chooseImage(layer) }} missing={unavailable} />
            <div className="design-layer-actions">
              <button type="button" className="icon-button compact boxed" title="Move layer up" aria-label="Move layer up"
                disabled={disabled || layers[index - 1]?.scope !== scope} onClick={() => onReorder(entry, 1)}><ArrowUp size={14} /></button>
              <button type="button" className="icon-button compact boxed" title="Move layer down" aria-label="Move layer down"
                disabled={disabled || layers[index + 1]?.scope !== scope} onClick={() => onReorder(entry, -1)}><ArrowDown size={14} /></button>
              {layer.kind === 'text' && scope === 'local' && hasClips &&
                <button type="button" className="icon-button compact boxed" title="Copy text to existing clips and the current range"
                  aria-label="Copy text to existing clips" disabled={disabled || !layer.text.trim()}
                  onClick={() => onCopyText(entry)}><Copy size={14} /></button>}
              <button type="button" className="icon-button compact design-remove" title="Remove layer" aria-label="Remove layer"
                disabled={disabled} onClick={() => onRemove(entry)}><Trash2 size={14} /></button>
            </div>
          </div>}
        </div>
      })}
      {(overview ? !projectEntries.length : !layers.length) && <small className="design-empty">No design layers yet.</small>}
    </div>
  </section>
}

export function LayerProperties({ layer, disabled, onChange, onReplace, missing }: {
  layer: DesignLayer; disabled: boolean; onChange: (layer: DesignLayer) => void; onReplace: () => void; missing: boolean
}) {
  const text = layer.kind === 'text' ? layer : null
  const position = designPosition(layer)
  return <>
    {text && <label>Text
      <textarea rows={2} value={text.text} placeholder="Text on the video" maxLength={TEXT_MAX_CHARS}
        disabled={disabled} onChange={event => onChange({ ...text, text: event.target.value })} />
    </label>}
    <div className="design-properties-main">
      <label>Size
        <PercentInput label="Layer size" min={text ? TEXT_MIN_SIZE * 100 : 2} max={text ? TEXT_MAX_SIZE * 100 : 100}
          value={Math.round(layer.size * 100)} onCommit={size => onChange({ ...layer, size: size / 100 })} disabled={disabled} />
      </label>
      <label>Opacity
        <PercentInput label="Layer opacity" min={0} max={100} value={Math.round(layer.opacity * 100)}
          onCommit={opacity => onChange({ ...layer, opacity: opacity / 100 })} disabled={disabled} />
      </label>
      <Choice label="Position" value={position as string} disabled={disabled}
        options={[...DESIGN_POSITIONS.map(([key, label]) => ({ value: key as string, label })), { value: 'custom', label: 'Custom' }]}
        onChange={next => onChange(next === 'custom'
          ? moveDesignLayer(layer, position.endsWith('left') ? 0.1 : position.endsWith('right') ? 0.9 : 0.5,
            position.startsWith('top') ? 0.1 : position.startsWith('bottom') ? 0.9 : 0.5)
          : setDesignPosition(layer, next as DesignPosition))} />
    </div>
    {position === 'custom' && <div className="design-properties-extra">
      <label>Horizontal
        <PercentInput label="Horizontal position" min={0} max={100} value={Math.round(layer.x * 100)}
          onCommit={value => onChange(moveDesignLayer(layer, value / 100, layer.y))} disabled={disabled} />
      </label>
      <label>Vertical
        <PercentInput label="Vertical position" min={0} max={100} value={Math.round(layer.y * 100)}
          onCommit={value => onChange(moveDesignLayer(layer, layer.x, value / 100))} disabled={disabled} />
      </label>
    </div>}
    {text && <div className="design-properties-extra">
      <Choice label="Font" value={text.font as string} disabled={disabled}
        options={TEXT_FONTS.map(font => ({ value: font as string, label: font }))}
        onChange={font => onChange({ ...text, font: font as TextFont })} />
      <label>Color
        <input type="color" value={text.color} disabled={disabled} onChange={event => onChange({ ...text, color: event.target.value })} />
      </label>
    </div>}
    {layer.kind === 'shape' && <div className="design-properties-extra shape">
      <label>Fill
        <input type="color" value={layer.color} disabled={disabled} onChange={event => onChange({ ...layer, color: event.target.value })} />
      </label>
      <Choice label="Shape" value={layer.shape as string} disabled={disabled}
        options={[{ value: 'rectangle', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }]}
        onChange={value => {
          const ellipse = value === 'ellipse'
          onChange({ ...layer, shape: ellipse ? 'ellipse' : 'rectangle', ratio: ellipse ? 1 : 4 })
        }} />
      <label>Height
        <PercentInput label="Shape height relative to width" value={Math.round(100 / layer.ratio)} min={9} max={500}
          onCommit={value => onChange({ ...layer, ratio: 100 / value })} disabled={disabled} />
      </label>
    </div>}
    {layer.kind === 'image' && <>
      {missing && <small className="design-warning" role="status">Image missing. Replace it to include it in the export.</small>}
      <button type="button" className="button outline small" disabled={disabled} onClick={onReplace}>
        <ImageIcon size={14} /> Replace image
      </button>
    </>}
  </>
}

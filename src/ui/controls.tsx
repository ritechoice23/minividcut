import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { clampFigure, readFigure, stepFigure, type Bounds } from './figure.ts'
import { isTyping, listPlace, matching, nextActive, typedText } from './listbox.ts'

/**
 * The controls every tab shares. Record drew them first and is the baseline: Edit, Clips and
 * the dialogs use these same components rather than a native select, a bare range or a
 * second set of buttons. Styles live in ui.css and use the `ui-` classes.
 */

export type Option<T> = { value: T; label: string; detail?: string }

/**
 * A drop-down of our own. Windows paints a native list itself, which ignores this panel's
 * spacing and colour and cannot show a second line, so the list is ours and is drawn above
 * everything. Focus stays on the button and `aria-activedescendant` says which row is current,
 * which keeps every key press in one place.
 */
export function Choice<T extends string | number>({ label, value, options, disabled, title, icon, inline, bare, onChange }: {
  label: string; value: T; options: Option<T>[]; disabled?: boolean; title?: string
  /** Shown before the value. */
  icon?: ReactNode
  /** Without the label above it, for the footer. */
  inline?: boolean
  /** A boxed button with no label above it, for a row or a fieldset that already names it. */
  bare?: boolean
  onChange: (value: T) => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [place, setPlace] = useState<CSSProperties>({})
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const typed = useRef({ text: '', at: 0 })
  const current = options.findIndex(option => option.value === value)
  const chosen = options[current]

  const locate = useCallback(() => {
    const box = trigger.current?.getBoundingClientRect()
    if (!box) return
    const view = { width: window.innerWidth, height: window.innerHeight }
    const { up, offset, ...size } = listPlace(box, options.length, view, list.current?.offsetWidth)
    setPlace({ ...size, [up ? 'bottom' : 'top']: offset })
  }, [options.length])

  const show = (on: boolean) => {
    if (disabled) return
    if (on) {
      setActive(current < 0 ? 0 : current)
      locate()
    }
    setOpen(on)
  }
  const close = () => { setOpen(false); trigger.current?.focus() }
  const choose = (index: number) => {
    const option = options[index]
    close()
    if (option && option.value !== value) onChange(option.value)
  }

  useLayoutEffect(() => {
    if (!open) return
    locate()
    // A panel scrolling under the list would leave it behind, so it follows or gives up.
    const follow = () => locate()
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!trigger.current?.contains(target) && !list.current?.contains(target)) setOpen(false)
    }
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [open, locate])

  useEffect(() => {
    if (open) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const keys = (event: KeyboardEvent) => {
    const { key } = event
    if (key === 'Escape' && open) { event.stopPropagation(); event.preventDefault(); close(); return }
    if (key === 'Tab') { setOpen(false); return }
    const moved = nextActive(key, active, options.length)
    if (moved !== null) {
      event.preventDefault()
      event.stopPropagation()
      if (open) setActive(moved)
      else show(true)
      return
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      return open ? choose(active) : show(true)
    }
    // Typing jumps to a name, as a native list does.
    if (isTyping(key, event.ctrlKey || event.altKey || event.metaKey)) {
      event.stopPropagation()
      typed.current = typedText(typed.current, key, performance.now())
      const found = matching(options.map(option => option.label), typed.current.text, open ? active : current)
      if (found < 0) return
      if (open) setActive(found)
      else onChange(options[found].value)
    }
  }

  const button = <button ref={trigger} type="button" id={id} role="combobox" aria-label={label} aria-haspopup="listbox"
    aria-expanded={open} aria-controls={open ? `${id}-list` : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}
    disabled={disabled} onClick={() => show(!open)} onKeyDown={keys}>
    {icon}<span>{chosen?.label ?? ''}</span><ChevronDown size={14} aria-hidden="true" />
  </button>

  // A dialog covers everything outside it, so a list that belongs to one is drawn inside it.
  const popup = open && createPortal(
    <div ref={list} id={`${id}-list`} className="ui-list" role="listbox" aria-label={label} style={place}>
      {options.map((option, index) => <button key={option.value} type="button" role="option" id={`${id}-${index}`}
        aria-selected={index === current} data-active={index === active} className={index === current ? 'on' : undefined}
        onPointerEnter={() => setActive(index)} onClick={() => choose(index)}>
        <span>{option.label}{option.detail && <small>{option.detail}</small>}</span>
        {index === current && <Check size={14} aria-hidden="true" />}
      </button>)}
    </div>, trigger.current?.closest('dialog') ?? document.body)

  if (inline || bare) return <span className={`ui-select ${inline ? 'inline' : 'bare'}${open ? ' open' : ''}`} title={title}>{button}{popup}</span>
  return <div className="ui-field" title={title}>
    <span id={`${id}-label`}>{label}</span>
    <span className={`ui-select${open ? ' open' : ''}`}>{button}{popup}</span>
  </div>
}

/** A value that can be typed instead of dragged, in whatever unit it is shown in. */
export type Edit = Bounds & { value: number; unit?: string; step?: number; onChange: (value: number) => void }

/**
 * A number with steppers. Arrow keys move it, Shift moves it ten times as far, Enter keeps
 * what was typed and Escape puts the old value back. A missing bound is no bound: nothing
 * here decides that a device cannot need a larger number than we expected.
 */
export function Figure({ label, value, unit, min, max, decimals = 0, step = 1, disabled, onChange }: Edit & { label: string; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const bounds = { min, max, decimals }
  const shown = `${value.toFixed(decimals)}${unit ? ` ${unit}` : ''}`
  const move = (direction: number, big: boolean) => onChange(stepFigure(value, direction, step, big, bounds))
  const commit = (text: string) => {
    setDraft(null)
    const read = readFigure(text)
    if (read !== null) onChange(clampFigure(read, bounds))
  }
  return <span className="ui-figure">
    <input type="text" inputMode="decimal" aria-label={label} disabled={disabled} value={draft ?? shown} size={1}
      style={{ width: `${Math.max(3, (draft ?? shown).length)}ch` }}
      onChange={event => setDraft(event.target.value)}
      onFocus={event => { setDraft(value.toFixed(decimals)); queueMicrotask(() => event.target.select()) }}
      onBlur={event => commit(event.target.value)}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') { setDraft(null); event.currentTarget.blur() }
        if (event.key === 'Enter') event.currentTarget.blur()
        const direction = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0
        if (!direction) return
        event.preventDefault()
        setDraft(null)
        move(direction, event.shiftKey)
      }} />
    <span className="ui-steps" aria-hidden="true">
      <button type="button" tabIndex={-1} disabled={disabled} onClick={() => move(1, false)}><ChevronUp size={11} /></button>
      <button type="button" tabIndex={-1} disabled={disabled} onClick={() => move(-1, false)}><ChevronDown size={11} /></button>
    </span>
  </span>
}

export function Slider({ label, shown, note, value, min, max, step, disabled, title, edit, onChange, onCommit, onReset }: {
  label: string; shown: string; value: number; min: number; max: number; step: number; disabled?: boolean; title?: string
  /** A word before the value, such as Auto. */
  note?: string
  /** Makes the value beside the label a field you can type in. */
  edit?: Edit
  onChange: (value: number) => void; onReset?: () => void
  /** The drag or key press has ended. */
  onCommit?: () => void
}) {
  const id = useId()
  return <div className="ui-slider" title={title}>
    <div><label htmlFor={id}>{label}</label>
      <span className="ui-value">{note && <small>{note}</small>}
        {edit ? <Figure label={`${label}, exact value`} disabled={disabled} {...edit} /> : <output htmlFor={id}>{shown}</output>}</span></div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-valuetext={shown}
      style={{ '--fill': (value - min) / (max - min || 1) } as CSSProperties}
      onChange={event => onChange(Number(event.target.value))} onDoubleClick={onReset} onPointerUp={onCommit} onKeyUp={onCommit} onBlur={onCommit} />
  </div>
}

export function Switch({ label, on, disabled, title, onChange }: {
  label: string; on: boolean; disabled?: boolean; title?: string; onChange: (on: boolean) => void
}) {
  return <button type="button" className="ui-switch" role="switch" aria-label={label} aria-checked={on} disabled={disabled} title={title} onClick={() => onChange(!on)} />
}

export type MenuItem = { group?: string; label: string; icon?: ReactNode; detail?: string; danger?: boolean; run: () => void }

/** A button that opens a short list. Arrow keys move through it and Escape returns to the button. */
export function Menu({ label, className, items, children }: { label: string; className: string; items: MenuItem[]; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [open])
  const close = () => { setOpen(false); trigger.current?.focus() }
  const keys = (event: KeyboardEvent) => {
    if (!open) return
    if (event.key === 'Escape') { event.stopPropagation(); close(); return }
    if (event.key === 'Tab') { setOpen(false); return }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const list = [...root.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    list[(list.indexOf(document.activeElement as HTMLElement) + step + list.length) % list.length]?.focus()
  }
  return <div className="ui-menu" ref={root} onKeyDown={keys}>
    <button ref={trigger} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen(value => !value)}>{children}</button>
    {open && <div className="ui-menu-list" role="menu" aria-label={label}>
      {items.map((item, index) => <div key={item.label + index} role="none">
        {item.group && item.group !== items[index - 1]?.group && <div className="ui-menu-group">{item.group}</div>}
        <button type="button" role="menuitem" className={item.danger ? 'danger' : undefined}
        onClick={() => { close(); item.run() }}>{item.icon}<span>{item.label}{item.detail && <small>{item.detail}</small>}</span></button></div>)}
    </div>}
  </div>
}

export function PanelTabs({ label, tabs, value, onSelect, marked }: {
  label: string; tabs: string[]; value: string; onSelect: (tab: string) => void
  /** A tab that shows a red dot, whichever tab is open: Live while streaming. */
  marked?: string
}) {
  return <div className="rec-panel-nav">
    <div role="group" className="ui-tabs" aria-label={label}>
      {tabs.map(tab => <button type="button" key={tab} aria-pressed={value === tab} onClick={event => {
        onSelect(tab)
        event.currentTarget.closest('aside')?.scrollTo(0, 0)
      }}>{tab}{marked === tab && <span className="rec-tab-dot" role="img" aria-label="(on air)" />}</button>)}
    </div>
  </div>
}


/** A slider with no label row, for a toolbar or a transport: the same track and thumb as Slider. */
export function Range({ label, value, min, max, step, disabled, title, onChange, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; disabled?: boolean; title?: string
  onChange: (value: number) => void
  /** The drag has ended. */
  onCommit?: () => void
}) {
  return <input className="ui-range" type="range" aria-label={label} title={title} min={min} max={max} step={step} value={value} disabled={disabled}
    style={{ '--fill': (value - min) / (max - min || 1) } as CSSProperties}
    onChange={event => onChange(Number(event.target.value))} onPointerUp={onCommit} onKeyUp={onCommit} />
}

/** A name with its switch at the end of the row. The whole row turns it. */
export function Toggle({ label, detail, on, disabled, title, onChange }: {
  label: string; detail?: string; on: boolean; disabled?: boolean; title?: string; onChange: (on: boolean) => void
}) {
  return <div className="ui-toggle" title={title}>
    <button type="button" className="ui-toggle-name" disabled={disabled} tabIndex={-1} onClick={() => onChange(!on)}>
      {label}{detail && <small>{detail}</small>}</button>
    <Switch label={label} on={on} disabled={disabled} onChange={onChange} />
  </div>
}

/** A short set of exclusive choices drawn as the segmented control every panel uses. */
export function Segmented<T extends string>({ label, options, value, onChange, wide }: {
  label: string; options: Option<T>[]; value: T; wide?: boolean; onChange: (value: T) => void
}) {
  return <div role="group" className={`ui-tabs${wide ? ' wide' : ''}`} aria-label={label}>
    {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>
}

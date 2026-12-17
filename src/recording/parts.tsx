import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'

/** A native list that looks like the design's drop-down buttons. */
export function Choice<T extends string | number>({ label, value, options, disabled, title, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; disabled?: boolean; title?: string; onChange: (value: T) => void
}) {
  return <label className="rec-field" title={title}>
    <span>{label}</span>
    <span className="rec-select">
      <select aria-label={label} value={value} disabled={disabled} onChange={event => {
        const option = options.find(item => String(item.value) === event.target.value)
        if (option) onChange(option.value)
      }}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  </label>
}

export function Slider({ label, shown, value, min, max, step, disabled, title, onChange, onReset }: {
  label: string; shown: string; value: number; min: number; max: number; step: number; disabled?: boolean; title?: string
  onChange: (value: number) => void; onReset?: () => void
}) {
  const id = useId()
  return <div className="rec-slider" title={title}>
    <div><label htmlFor={id}>{label}</label><output htmlFor={id}>{shown}</output></div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-valuetext={shown}
      style={{ '--fill': (value - min) / (max - min || 1) } as CSSProperties}
      onChange={event => onChange(Number(event.target.value))} onDoubleClick={onReset} />
  </div>
}

export function Switch({ label, on, disabled, title, onChange }: {
  label: string; on: boolean; disabled?: boolean; title?: string; onChange: (on: boolean) => void
}) {
  return <button type="button" className="rec-switch" role="switch" aria-label={label} aria-checked={on} disabled={disabled} title={title} onClick={() => onChange(!on)} />
}

/** A name that is being typed. Enter or leaving it keeps the new one, Escape keeps the old one. */
export function NameInput({ value, onDone }: { value: string; onDone: (name: string | null) => void }) {
  const dropped = useRef(false)
  return <input className="rec-name" autoFocus aria-label="Name" defaultValue={value} maxLength={40} onFocus={event => event.target.select()}
    onBlur={event => onDone(dropped.current ? null : event.target.value.trim() || null)}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') dropped.current = true
      if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
    }} />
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
  return <div className="rec-menu" ref={root} onKeyDown={keys}>
    <button ref={trigger} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
      onClick={() => setOpen(value => !value)}>{children}</button>
    {open && <div className="rec-menu-list" role="menu" aria-label={label}>
      {items.map((item, index) => <div key={item.label + index} role="none">
        {item.group && item.group !== items[index - 1]?.group && <div className="rec-menu-group">{item.group}</div>}
        <button type="button" role="menuitem" className={item.danger ? 'danger' : undefined}
        onClick={() => { close(); item.run() }}>{item.icon}<span>{item.label}{item.detail && <small>{item.detail}</small>}</span></button></div>)}
    </div>}
  </div>
}

export type Question = {
  title: string; body: ReactNode
  actions: { label: string; primary?: boolean; run: () => void }[]
}

/** One question at a time. It sits above every tab, because a take can be running behind any of them. */
export function Ask({ question, onClose }: { question: Question | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (question && !dialog.current?.open) dialog.current?.showModal()
    if (!question && dialog.current?.open) dialog.current.close()
  }, [question])
  return createPortal(<dialog ref={dialog} className="rec-ask" aria-labelledby="rec-ask-title"
    onCancel={event => { event.preventDefault(); onClose() }} onKeyDown={event => event.stopPropagation()}>
    {question && <>
      <h2 id="rec-ask-title">{question.title}</h2>
      <p>{question.body}</p>
      <footer>{question.actions.map(action => <button key={action.label} type="button" autoFocus={action.primary}
        className={`rec-button${action.primary ? ' primary' : ''}`} onClick={() => { onClose(); action.run() }}>{action.label}</button>)}</footer>
    </>}
  </dialog>, document.body)
}

export function PanelTabs({ label, tabs, value, onSelect }: {
  label: string; tabs: string[]; value: string; onSelect: (tab: string) => void
}) {
  return <div className="rec-panel-nav">
    <div role="group" className="rec-tabs" aria-label={label}>
      {tabs.map(tab => <button type="button" key={tab} aria-pressed={value === tab} onClick={event => {
        onSelect(tab)
        event.currentTarget.closest('aside')?.scrollTo(0, 0)
      }}>{tab}</button>)}
    </div>
  </div>
}

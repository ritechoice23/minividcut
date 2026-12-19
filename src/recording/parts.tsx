import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

export * from '../ui/controls'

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
        className={`ui-button${action.primary ? ' primary' : ''}`} onClick={() => { onClose(); action.run() }}>{action.label}</button>)}</footer>
    </>}
  </dialog>, document.body)
}

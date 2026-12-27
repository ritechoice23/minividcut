// The feedback dialog, opened from anywhere: a problem report or a feature request. It is drawn
// beside the app, so it still opens after a screen, or the whole window, has failed.
import { invoke } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'
import { Bug, ExternalLink, Lightbulb, LoaderCircle, Send, X } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  canSend, changeFeedback, clearFeedback, closeFeedback, feedbackReport, issueDraft, ISSUES_URL, MAX_DETAILS, MAX_STEPS,
  MAX_TITLE, systemLine, useFeedback, useFeedbackOpen,
} from './feedback'
import './feedback.css'

const WORDS = {
  bug: { title: 'For example: Export stops at 90%', details: 'What happened?', hint: 'What you did, what you expected and what you saw instead' },
  feature: { title: 'For example: Export to GIF', details: 'What would you like MiniVidCut to do?', hint: 'What you are trying to make, and how this would help' },
}

export function FeedbackDialog() {
  return useFeedbackOpen() ? <OpenDialog /> : null
}

function OpenDialog() {
  const id = useId()
  const draft = useFeedback()
  const [version, setVersion] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<number | null>(null)
  const [notice, setNotice] = useState('')
  /** The feedback service did not take it, so GitHub is offered. */
  const [failed, setFailed] = useState(false)
  useEffect(() => { void getVersion().then(setVersion).catch(() => {}) }, [])
  const words = WORDS[draft.kind]
  const system = systemLine(version, navigator.userAgent)

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!canSend(draft) || sending) return
    setSending(true)
    setNotice('')
    setFailed(false)
    try {
      setSent(await invoke<number>('send_feedback', { report: feedbackReport(draft, system) }))
      clearFeedback()
    } catch (error) {
      setFailed(true)
      setNotice(typeof error === 'string' ? error : 'Could not send your feedback. Try again.')
    } finally {
      setSending(false)
    }
  }

  async function openDraft() {
    const { url, copy } = issueDraft(draft, system)
    try {
      if (copy) await navigator.clipboard.writeText(copy)
      await invoke('open_external', { url })
      setNotice(copy
        ? 'Your text is long, so it was copied. Paste it into the draft that opened in your browser, then submit it there.'
        : 'A draft opened in your browser. Check it and submit it there.')
    } catch {
      setNotice('Could not open the draft. Your text is still here, so you can try again.')
    }
  }

  const openPage = (url: string) => void invoke('open_external', { url }).catch(() => setNotice('Could not open your browser.'))

  // The role is written out because Space looks for it before it plays the video behind.
  return createPortal(<dialog role="dialog" className="shortcut-dialog feedback-dialog" aria-labelledby={`${id}-heading`}
    ref={node => { if (node && !node.open) node.showModal() }}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); closeFeedback() }}>
    <div className="section-title"><h2 id={`${id}-heading`} className="display-title">Send feedback</h2>
      <button type="button" className="icon-button" aria-label="Close feedback" onClick={closeFeedback}><X size={18} /></button></div>
    {sent !== null ? <div className="feedback-form">
      <p role="status">Thank you. Your feedback was sent as issue #{sent}, where you can follow what happens to it.</p>
      <div className="feedback-actions">
        <button type="button" autoFocus className="button primary small" onClick={closeFeedback}>Done</button>
        <button type="button" className="button outline small" onClick={() => openPage(`${ISSUES_URL}/${sent}`)}><ExternalLink size={14} /> View it</button>
        <button type="button" className="button ghost small" onClick={() => setSent(null)}>Send another</button>
      </div>
      {notice && <p className="settings-status" role="status">{notice}</p>}
    </div> : <form className="feedback-form" onSubmit={event => void send(event)}>
      <fieldset disabled={sending}>
        <div className="seg" role="group" aria-label="Kind of feedback">
          <button type="button" aria-pressed={draft.kind === 'bug'} onClick={() => changeFeedback({ kind: 'bug' })}><Bug size={13} /> Report a problem</button>
          <button type="button" aria-pressed={draft.kind === 'feature'} onClick={() => changeFeedback({ kind: 'feature' })}><Lightbulb size={13} /> Request a feature</button>
        </div>
        <label htmlFor={`${id}-title`}>Title</label>
        <input id={`${id}-title`} type="text" autoFocus required maxLength={MAX_TITLE} placeholder={words.title} value={draft.title}
          onChange={event => changeFeedback({ title: event.target.value })} />
        <label htmlFor={`${id}-details`}>{words.details}</label>
        <textarea id={`${id}-details`} rows={5} required maxLength={MAX_DETAILS} placeholder={words.hint} value={draft.details}
          onChange={event => changeFeedback({ details: event.target.value })} />
        {draft.kind === 'bug' && <>
          <label htmlFor={`${id}-steps`}>Steps to make it happen again <small>Optional</small></label>
          <textarea id={`${id}-steps`} rows={3} maxLength={MAX_STEPS} value={draft.steps} onChange={event => changeFeedback({ steps: event.target.value })} />
        </>}
        <label className="feedback-system"><input type="checkbox" checked={draft.includeSystem}
          onChange={event => changeFeedback({ includeSystem: event.target.checked })} /> Include “{system}”</label>
      </fieldset>
      <p className="settings-status">This is posted publicly on GitHub without your name. Leave out private details, such as names in files and folders.</p>
      {notice && <p className="settings-status feedback-notice" role="status">{notice}</p>}
      <div className="feedback-actions">
        <button type="submit" className="button primary small" disabled={!canSend(draft) || sending}>
          {sending ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />} {sending ? 'Sending…' : 'Send'}</button>
        {failed && <button type="button" className="button outline small" disabled={!canSend(draft) || sending}
          onClick={() => void openDraft()}><ExternalLink size={14} /> Finish on GitHub instead</button>}
        <button type="button" className="button ghost small" onClick={() => openPage(ISSUES_URL)}>See what others sent</button>
      </div>
    </form>}
  </dialog>, document.body)
}

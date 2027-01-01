import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { Sparkles } from 'lucide-react'
import { editDuration, type EditDocument } from '../edit-doc.ts'
import { creditLines } from '../edit-credits'
import { DESCRIPTION_LIMIT, descriptionText, putThumb, setPost, TITLE_LIMIT, type Post, type Thumb } from '../edit-post.ts'
import { drawThumb, thumbFile } from '../edit-thumbnail'
import type { Preferences } from '../preferences'
import { Slider } from '../ui/controls'
import { clock, message } from './edits-format.ts'
import { canWriteUnasked, writePost } from './write-post.ts'
import './post.css'

type Apply = (next: EditDocument, label: string, run?: string) => boolean

/** The thumbnail YouTube gets, and the moment of the video it shows. Its design is changed by asking the assistant. */
export function Thumbnail({ doc, thumb, apply, say, pick }: { doc: EditDocument; thumb: Thumb; apply: Apply; say: (text: string) => void; pick: (id: string) => void }) {
  const list = doc.thumbs ?? []
  const last = Math.max(0.1, editDuration(doc) - 0.05)
  const move = (at: number) => {
    // The one suggested at first is kept with the edit once it is changed.
    const { id, ...design } = thumb
    const kept = list.some(entry => entry.id === id)
    const made = putThumb(doc, kept ? id : undefined, kept ? { at } : { ...design, at })
    if (apply(made.doc, 'Change the thumbnail', `thumb${made.id}at`)) pick(made.id)
  }
  return <section aria-label="Thumbnail">
    <div className="post-head"><h3>Thumbnail</h3>
      {list.length > 1 && <div className="ui-tabs">{list.map((entry, at) => <button key={entry.id} type="button" aria-pressed={entry === thumb} aria-label={`Thumbnail ${at + 1}`} onClick={() => pick(entry.id)}>{at + 1}</button>)}</div>}
    </div>
    <ThumbView key={thumb.id} doc={doc} thumb={thumb} say={say} />
    <Slider label="Moment" shown={clock(thumb.at)} min={0} max={last} step={0.1} value={Math.min(thumb.at, last)} onChange={move} />
  </section>
}

function ThumbView({ doc, thumb, say }: { doc: EditDocument; thumb: Thumb; say: (text: string) => void }) {
  const view = useRef<HTMLCanvasElement>(null)
  const drawn = useRef<HTMLCanvasElement | null>(null)
  const [state, setState] = useState<{ busy: boolean; why: string }>({ busy: true, why: '' })
  // Words for posting do not change the picture, so typing them does not draw it again.
  const { items, media, format, tracks } = doc
  useEffect(() => {
    const job = new AbortController()
    setState({ busy: true, why: '' })
    const timer = setTimeout(() => {
      drawThumb(doc, thumb, job.signal, percent => { if (!job.signal.aborted) setState({ busy: true, why: `Finding the person… ${percent}%` }) }).then(canvas => {
        if (job.signal.aborted) return
        drawn.current = canvas
        view.current?.getContext('2d')?.drawImage(canvas, 0, 0)
        setState({ busy: false, why: '' })
      }).catch(error => { if (!job.signal.aborted) { drawn.current = null; setState({ busy: false, why: message(error) }) } })
    }, 250)
    return () => { clearTimeout(timer); job.abort() }
  }, [items, media, format, tracks, thumb])
  const keep = async () => {
    if (!drawn.current) return
    try {
      const { bytes, kind } = await thumbFile(drawn.current)
      const name = `${doc.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'Video'} thumbnail.${kind}`
      const path = await save({ title: 'Save the thumbnail', defaultPath: name, filters: [{ name: kind === 'png' ? 'PNG picture' : 'JPG picture', extensions: [kind] }] })
      if (!path) return
      const full = path.toLowerCase().endsWith(`.${kind}`) ? path : `${path}.${kind}`
      await invoke('save_thumbnail', bytes, { headers: { path: encodeURIComponent(full) } })
      say(`Saved to ${full}.`)
    } catch (error) { say(message(error)) }
  }
  return <div className="post-picture"><canvas ref={view} width={1280} height={720} role="img" aria-label={`Thumbnail${thumb.title ? `: ${thumb.title}` : ''}`} />
    {state.why ? <p role={state.busy ? 'status' : 'alert'}>{state.why}</p>
      : <button type="button" className="text-button" disabled={state.busy || !isTauri()} onClick={() => void keep()}>Save picture</button>}</div>
}

/** Edits whose post was already written without being asked for, so it happens once. */
const written = new Set<string>()

/** The title and the description with its hashtags. They are written from the speech when they are still empty. */
export function PostWords({ doc, apply, preferences }: { doc: EditDocument; apply: Apply; preferences: Preferences }) {
  const post = doc.post ?? { title: '', description: '', tags: [] }
  const [busy, setBusy] = useState('')
  const [why, setWhy] = useState('')
  const latest = useRef({ doc, apply })
  latest.current = { doc, apply }
  const shown = useRef(true)
  const set = (patch: Partial<Post>) => apply(setPost(doc, { ...post, ...patch }), 'Write the post text', `post${Object.keys(patch)[0]}`)
  const write = async (replace: boolean) => {
    setWhy('')
    setBusy('Writing…')
    try {
      const made = await writePost(doc, preferences, text => { if (shown.current) setBusy(text) })
      if (!made || !shown.current) return
      const { doc: now, apply: put } = latest.current
      const old = now.post ?? { title: '', description: '', tags: [] }
      // What the person typed meanwhile stays, unless they asked for new words.
      const title = replace || !old.title.trim() ? made.title : old.title
      const fresh = made.description && (replace || !descriptionText(old).trim())
      put(setPost(now, { title, ...(fresh ? { description: made.description, tags: [] } : { description: old.description, tags: old.tags }) }), 'Write the post text')
    } catch (error) { if (shown.current) setWhy(message(error)) } finally { if (shown.current) setBusy('') }
  }
  useEffect(() => {
    shown.current = true
    if (!post.title && !descriptionText(post) && !written.has(doc.id) && canWriteUnasked(doc, preferences)) { written.add(doc.id); void write(false) }
    return () => { shown.current = false }
  }, [])
  const credits = creditLines(doc)
  return <section aria-label="Title and description">
    <div className="post-head"><h3>Title and description</h3>
      <button type="button" className="text-button" disabled={!!busy} onClick={() => void write(true)}><Sparkles size={14} aria-hidden="true" /> {busy || (post.title ? 'Write again' : 'Write for me')}</button></div>
    <input aria-label="Title" placeholder="Title" value={post.title} maxLength={TITLE_LIMIT} onChange={event => set({ title: event.target.value })} />
    <textarea aria-label="Description" placeholder="Description and #hashtags" rows={4} maxLength={DESCRIPTION_LIMIT} value={descriptionText(post)} onChange={event => set({ description: event.target.value, tags: [] })} />
    {credits.length > 0 && <p className="note">Credits for the sounds you used are added at the end.</p>}
    {why && <p className="note bad" role="alert">{why}</p>}
  </section>
}

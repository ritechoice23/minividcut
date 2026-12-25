import { useEffect, useId, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { editDuration, type EditDocument } from '../edit-doc.ts'
import { creditLines } from '../edit-credits'
import { DESCRIPTION_LIMIT, MAX_THUMBS, MAX_THUMB_TITLE, postText, putThumb, readTags, setPost, setThumbs, TITLE_LIMIT, type Post, type PostProblem, type Thumb } from '../edit-post.ts'
import { drawThumb, thumbFile } from '../edit-thumbnail'
import { Choice, Slider, Toggle } from '../ui/controls'
import { clock, message } from './edits-format.ts'
import './post.css'

type Apply = (next: EditDocument, label: string, run?: string) => boolean

/** Up to three thumbnails. The picked one is shown, can be changed, and is the one YouTube gets. */
export function Thumbnails({ doc, time, apply, say, picked, pick }: { doc: EditDocument; time: number; apply: Apply; say: (text: string) => void; picked?: string; pick: (id: string) => void }) {
  const list = doc.thumbs ?? []
  const thumb = list.find(entry => entry.id === picked) ?? list[0]
  const length = editDuration(doc)
  // Open for a thumbnail without words yet, and then as the person leaves it.
  const [changing, change] = useState(!list[0]?.title)
  const add = () => {
    try { const made = putThumb(doc, undefined, { back: doc.format === 'portrait' ? 'blur' : 'frame' }, Math.min(time, Math.max(0, length - 0.05))); if (apply(made.doc, 'Add a thumbnail')) pick(made.id) } catch (error) { say(message(error)) }
  }
  const set = (patch: Partial<Thumb>) => { if (thumb) apply(putThumb(doc, thumb.id, patch).doc, 'Change the thumbnail', `thumb${thumb.id}${Object.keys(patch)[0]}`) }
  return <section aria-label="Thumbnail">
    <div className="post-head"><h3>Video and thumbnail</h3>
      {list.length > 1 && <div className="ui-tabs">{list.map((entry, at) => <button key={entry.id} type="button" aria-pressed={entry === thumb} aria-label={`Thumbnail ${at + 1}`} onClick={() => pick(entry.id)}>{at + 1}</button>)}</div>}
      {list.length > 0 && list.length < MAX_THUMBS && <button type="button" className="text-button" onClick={add}><Plus size={14} aria-hidden="true" /> Another</button>}
    </div>
    {!thumb ? <div className="post-empty"><p>Start with the picture at {clock(time)}, then add a few large words.</p>
      <button type="button" className="button primary small" disabled={!length} onClick={add}>Make a thumbnail</button></div>
      : <>
        <ThumbView key={thumb.id} doc={doc} thumb={thumb} say={say} />
        <details className="post-more" open={changing} onToggle={event => change(event.currentTarget.open)}><summary>Change this thumbnail</summary>
        <label className="post-field">Words on it<input value={thumb.title} maxLength={MAX_THUMB_TITLE} placeholder="Two to five words" onChange={event => set({ title: event.target.value })} /></label>
        <Slider label="Moment" shown={clock(thumb.at)} min={0} max={Math.max(0.1, length - 0.05)} step={0.1} value={Math.min(thumb.at, length)} onChange={at => set({ at })} />
        <div className="post-pair">
          <Choice label="Words go" value={thumb.place} options={[{ value: 'left', label: 'On the left' }, { value: 'right', label: 'On the right' }, { value: 'bottom', label: 'Along the bottom' }]} onChange={place => set({ place })} />
          <Choice label="Behind" value={thumb.back.startsWith('#') ? 'color' : thumb.back} options={[{ value: 'frame', label: 'The picture' }, { value: 'blur', label: 'The picture, blurred' }, { value: 'color', label: 'A color' }]} onChange={back => set({ back: back === 'color' ? '#1f2430' : back })} />
        </div>
        <div className="post-colors">
          <label>Words<input type="color" value={thumb.color} onChange={event => set({ color: event.target.value })} /></label>
          <label>Bar<input type="color" value={thumb.accent} onChange={event => set({ accent: event.target.value })} /></label>
          {thumb.back.startsWith('#') && <label>Behind<input type="color" value={thumb.back} onChange={event => set({ back: event.target.value })} /></label>}
        </div>
        <Toggle label="Cut the person out" on={thumb.person} onChange={person => set({ person })} />
        <button type="button" className="text-button" onClick={() => apply(setThumbs(doc, list.filter(entry => entry !== thumb)), 'Remove a thumbnail')}><Trash2 size={13} aria-hidden="true" /> Remove this thumbnail</button>
        </details>
      </>}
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
  return <>
    <div className="post-picture"><canvas ref={view} width={1280} height={720} role="img" aria-label={`Thumbnail${thumb.title ? `: ${thumb.title}` : ''}`} />
      {state.why && <p role={state.busy ? 'status' : 'alert'}>{state.why}</p>}</div>
    <button type="button" className="button outline small" disabled={state.busy || !!state.why || !isTauri()} onClick={() => void keep()}>Save picture</button>
  </>
}

/** The title, description and hashtags, with what is wrong with them. */
export function PostWords({ doc, apply, say, problems }: { doc: EditDocument; apply: Apply; say: (text: string) => void; problems: readonly PostProblem[] }) {
  const post = doc.post ?? { title: '', description: '', tags: [] }
  // Typed as it is, and turned into tags when the field is left.
  const [typing, type] = useState<string | null>(null)
  const id = useId()
  const set = (patch: Partial<Post>) => apply(setPost(doc, { ...post, ...patch }), 'Write the post text', `post${Object.keys(patch)[0]}`)
  const credits = creditLines(doc)
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); say(`${what} copied.`) } catch { say('It could not be copied. Select the text and copy it by hand.') } }
  return <section aria-label="What people read">
    <div className="post-head"><h3>What people read</h3></div>
    <label className="post-field" htmlFor={`${id}t`}><span>Title <small>{[...post.title].length} of {TITLE_LIMIT}</small></span></label>
    <div className="post-line"><input id={`${id}t`} value={post.title} maxLength={300} onChange={event => set({ title: event.target.value })} />
      <button type="button" className="icon-button" aria-label="Copy the title" title="Copy the title" disabled={!post.title} onClick={() => void copy(post.title, 'Title')}><Copy size={15} aria-hidden="true" /></button></div>
    <label className="post-field">Description<textarea rows={7} maxLength={DESCRIPTION_LIMIT} value={post.description} onChange={event => set({ description: event.target.value })} /></label>
    <label className="post-field">Hashtags<input value={typing ?? post.tags.map(tag => `#${tag}`).join(' ')} placeholder="#christmas #family"
      onChange={event => type(event.target.value)} onBlur={() => { if (typing !== null) set({ tags: readTags(typing) }); type(null) }} /></label>
    {credits.length > 0 && <div className="post-credits"><strong>Added for you: credits for the sounds used</strong>{credits.map(line => <span key={line}>{line}</span>)}</div>}
    {problems.length > 0 && <ul className="post-problems">{problems.map(problem => <li key={problem.text} className={problem.stops ? 'stops' : undefined}>{problem.text}</li>)}</ul>}
    <button type="button" className="button outline small" disabled={!postText(doc)} onClick={() => void copy(postText(doc), 'Description, credits and hashtags')}><Copy size={14} aria-hidden="true" /> Copy description and hashtags</button>
  </section>
}

import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { CAPTION_SETTINGS, captionProps } from '../edit-caption-look'
import { isClip, mediaById, type EditDocument, type Item } from '../edit-doc'
import type { Props } from '../edit-properties'
import { setProps } from '../edit-render'
import { captionTargets } from '../edit-tiles'
import { Segmented, Toggle } from '../ui/controls'
import { setCaptionScope, setCaptionView, useCaptionScope, useCaptionView, type CaptionView } from './caption-scope'
import { CaptionSettings } from './CaptionSettings'
import { CaptionText } from './CaptionText'
import { addFont } from '../styles/fonts'
import { OwnFontButton } from '../styles/OwnFontButton'

/** The captions of the edit in the right-hand panel: how they look in one tab, and what they say in the other. */
export function CaptionPanel({ doc, item, time, targetDoc, applyEdit, endRun, seek }: {
  doc: EditDocument
  item: Item | undefined
  time: number
  targetDoc: () => EditDocument | null
  applyEdit: (next: EditDocument, label?: string, runKey?: string) => boolean
  endRun: () => void
  seek: (time: number) => void
}) {
  const view = useCaptionView()
  const [picked, pick] = useState('')
  const scope = useCaptionScope()
  const clips = doc.items.filter(isClip)
  const chosen = item && isClip(item) ? item : undefined
  const one = scope === 'one' && !!chosen
  const shown = chosen ?? clips[0]
  // With a clip selected, its recording. Otherwise any recording on the timeline that has captions.
  const files = chosen ? [] : doc.media.filter(entry => entry.transcript.length && clips.some(clip => clip.media === entry.id))
  const media = (chosen && mediaById(doc, chosen.media)) || files.find(entry => entry.id === picked) || files[0] || (shown && mediaById(doc, shown.media))
  if (!shown) return <p className="edit-hint">Put a video on the timeline, and its captions are set here.</p>
  const change = (patch: Props, key: string) => {
    const current = targetDoc()
    if (!current) return
    const ids = captionTargets(current.items.filter(isClip).map(clip => clip.id), chosen?.id, scope)
    applyEdit(ids.reduce((next, id) => setProps(next, id, patch), current), 'Captions', `captions-${one ? shown.id : 'all'}-${key}`)
  }
  const props = shown.props ?? {}
  // The eye on the Captions track hides them too, so turning them on here has to undo that as well.
  const tracks = new Set((one ? [shown] : clips).map(clip => clip.track))
  const unseen = doc.tracks.some(track => track.id === shown.track && track.captionsHidden)
  const show = (on: boolean) => {
    const current = targetDoc()
    if (!current) return
    if (!on || !unseen) { change({ caption: on ? undefined : 'Off' }, 'caption'); return }
    const ids = captionTargets(current.items.filter(isClip).map(clip => clip.id), chosen?.id, scope)
    const seen = { ...current, updatedAt: Date.now(), tracks: current.tracks.map(track => tracks.has(track.id) ? { ...track, captionsHidden: false } : track) }
    applyEdit(ids.reduce((next, id) => next.items.find(entry => entry.id === id)?.props?.caption === 'Off' ? setProps(next, id, { caption: undefined }) : next, seen), 'Captions')
  }
  const own = Object.keys(captionProps(props)).some(key => key !== 'caption')
  const lines = media?.transcript.length ?? 0
  const tabs: { value: CaptionView; label: string }[] = [{ value: 'style', label: 'Style' }, { value: 'text', label: lines ? `Text · ${lines}` : 'Text' }]
  return <div className="caption-panel">
    <div className="caption-views"><Segmented label="Captions" wide value={view} onChange={setCaptionView} options={tabs} /></div>
    {view === 'text' ? media && <CaptionText key={media.id} doc={doc} media={media} files={files} onMedia={pick} time={time} seek={seek} commit={next => applyEdit(next, 'Captions')} /> : <>
    {chosen && clips.length > 1 && <Segmented label="Changes go to" wide value={scope} onChange={setCaptionScope}
      options={[{ value: 'all', label: `All ${clips.length} clips` }, { value: 'one', label: 'This clip' }]} />}
    <Toggle label="Show captions" detail={unseen ? 'Hidden with the eye on the Captions track' : undefined} on={props.caption !== 'Off' && !unseen} onChange={show} />
    {props.caption !== 'Off' && <>
      <CaptionSettings props={props} fonts={doc.fonts?.map(font => font.name)} onChange={change} onCommit={endRun} />
      <OwnFontButton onFont={font => { const current = targetDoc(); if (!current) return; const ids = captionTargets(current.items.filter(isClip).map(clip => clip.id), chosen?.id, scope); applyEdit(ids.reduce((next, id) => setProps(next, id, { captionFont: font.name }), addFont(current, font)), 'Captions') }} />
      <button type="button" className="button outline small" disabled={!own} onClick={() => change(Object.fromEntries(CAPTION_SETTINGS.map(key => [key, undefined])), 'reset')}><RotateCcw size={13} aria-hidden="true" /> Back to the style</button>
    </>}
    </>}
  </div>
}

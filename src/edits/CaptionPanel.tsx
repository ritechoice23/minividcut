import { RotateCcw } from 'lucide-react'
import { CAPTION_SETTINGS, captionProps } from '../edit-caption-look'
import { isClip, mediaById, type EditDocument, type Item } from '../edit-doc'
import type { Props } from '../edit-properties'
import { setProps } from '../edit-render'
import { captionTargets } from '../edit-tiles'
import { EditCaptions } from '../EditCaptions'
import { Segmented, Toggle } from '../ui/controls'
import { setCaptionScope, useCaptionScope } from './caption-scope'
import { CaptionSettings } from './CaptionSettings'

/** The captions of the edit in the Inspector: how they look, and below that what they say. */
export function CaptionPanel({ doc, item, targetDoc, applyEdit, endRun }: {
  doc: EditDocument
  item: Item | undefined
  targetDoc: () => EditDocument | null
  applyEdit: (next: EditDocument, label?: string, runKey?: string) => boolean
  endRun: () => void
}) {
  const scope = useCaptionScope()
  const clips = doc.items.filter(isClip)
  const chosen = item && isClip(item) ? item : undefined
  const one = scope === 'one' && !!chosen
  const shown = chosen ?? clips[0]
  const media = (chosen && mediaById(doc, chosen.media)) || doc.media.find(entry => entry.transcript.length) || doc.media.find(entry => entry.kind !== 'image')
  if (!shown) return <p className="edit-hint">Put a video on the timeline, and its captions are set here.</p>
  const change = (patch: Props, key: string) => {
    const current = targetDoc()
    if (!current) return
    const ids = captionTargets(current.items.filter(isClip).map(clip => clip.id), chosen?.id, scope)
    applyEdit(ids.reduce((next, id) => setProps(next, id, patch), current), 'Captions', `captions-${one ? shown.id : 'all'}-${key}`)
  }
  const props = shown.props ?? {}
  const own = Object.keys(captionProps(props)).some(key => key !== 'caption')
  return <div className="caption-panel">
    {chosen && clips.length > 1 && <Segmented label="Changes go to" wide value={scope} onChange={setCaptionScope}
      options={[{ value: 'all', label: `All ${clips.length} clips` }, { value: 'one', label: 'This clip' }]} />}
    <Toggle label="Show captions" on={props.caption !== 'Off'} onChange={on => change({ caption: on ? undefined : 'Off' }, 'caption')} />
    {props.caption !== 'Off' && <>
      <CaptionSettings props={props} onChange={change} onCommit={endRun} />
      <button type="button" className="button outline small" disabled={!own} onClick={() => change(Object.fromEntries(CAPTION_SETTINGS.map(key => [key, undefined])), 'reset')}><RotateCcw size={13} aria-hidden="true" /> Back to the style</button>
    </>}
    {media && <EditCaptions key={media.id} media={media} doc={doc} commit={next => applyEdit(next, 'Captions')} />}
  </div>
}

import { useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { mediaById, type EditDocument, type Item } from '../edit-doc.ts'
import { BEHIND, type Behind, type Props } from '../edit-properties'
import { makeOutline, missingParts, outlineJob, outlineOf, retryOutline, spanOf } from '../edit-outline.ts'
import { useCutoutModels } from '../recording/cutout'
import { Choice, Slider, Toggle } from '../ui/controls'
import { stopOutline, useOutlineVersion } from './OutlineNote'

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`

/** Shows only the person in a video or photo, over something else. */
export function RemoveBackground({ doc, item, update, finish }: {
  doc: EditDocument
  item: Item
  update: (props: Props, key?: string) => void
  finish: () => void
}) {
  useOutlineVersion()
  const behind = item.props?.behind
  const models = useCutoutModels()
  const [color, setColor] = useState('#1f2430')
  const media = 'media' in item ? mediaById(doc, item.media) : undefined
  if ((item.kind !== 'clip' && item.kind !== 'image') || !media) return null
  const set = (patch: Partial<Behind>, key = '') => update({ behind: { ...BEHIND, ...behind, ...patch } }, item.id + 'behind' + key)
  const outline = outlineOf(media.path)
  const job = outlineJob(media.path)
  const spans = [spanOf(item)]
  const missing = !!outline && missingParts(outline, spans).length > 0
  const { overview, progress, problem } = models
  const wanted = overview?.models.find(model => model.id === overview.recommended)
  const install = async () => { if (wanted) { await models.install(wanted.id); retryOutline(media.path) } }
  const filled = !!behind && behind.with.startsWith('#')
  return <fieldset className="remove-background"><legend>Background</legend>
    <Toggle label="Remove the background" on={!!behind} disabled={overview?.supported === false}
      title={overview?.supported === false ? 'This computer cannot run the models that find a person' : undefined}
      onChange={on => update({ behind: on ? BEHIND : undefined }, item.id + 'behind')} />
    {behind && <>
      {outline && !outline.model && wanted && missing && <>
        <p className="edit-hint">Finding the person needs {wanted.name}, a one-time download of {mb(wanted.bytes + (overview!.runtimeInstalled ? 0 : overview!.runtimeBytes))}. Your video stays on this computer.</p>
        {progress ? <p className="edit-hint" role="status"><LoaderCircle className="spin" size={14} aria-hidden="true" /> {progress.text} <button type="button" className="text-button" onClick={models.cancel}>Cancel</button></p>
          : <button type="button" className="button small outline" onClick={() => void install()}>Download it</button>}
      </>}
      {problem && <p className="edit-hint" role="alert">{problem}</p>}
      {job?.state === 'making' && <div className="outline-progress">
        <progress max={100} value={job.percent} aria-label="Outlining the person" />
        <button type="button" className="text-button" onClick={() => stopOutline(media.path)}>Cancel</button>
      </div>}
      {job?.state === 'failed' && <p className="edit-hint" role="alert">{job.why}</p>}
      {(job?.state === 'failed' || job?.state === 'canceled') && (!outline || (missing && outline.model)) && <>
        {job.state === 'canceled' && <p className="edit-hint">Part of this {item.kind === 'clip' ? 'clip' : 'photo'} still shows its background.</p>}
        <button type="button" className="button small outline" onClick={() => retryOutline(media.path)}>Outline the person</button>
      </>}
      <Choice label="Behind them" value={filled ? 'color' : behind.with}
        options={[{ value: 'below', label: 'The track below' }, { value: 'own', label: 'Their own background', detail: 'With colors of its own, and things behind the person' }, { value: 'blur', label: 'Their own background, blurred' }, { value: 'color', label: 'A color' }]}
        onChange={value => set({ with: value === 'color' ? color : value })} />
      {filled && <label className="studio-choice">Color<input type="color" value={behind.with} onChange={event => { setColor(event.target.value); set({ with: event.target.value }, 'color') }} /></label>}
      <Slider label="Trim edge" shown={String(Math.round(behind.edge))} min={-100} max={100} step={1} value={behind.edge} onChange={edge => set({ edge }, 'edge')} onCommit={finish} />
      <Slider label="Soft edge" shown={String(Math.round(behind.soft))} min={0} max={100} step={1} value={behind.soft} onChange={soft => set({ soft }, 'soft')} onCommit={finish} />
      <Slider label="Repair hair and edges" shown={String(Math.round(behind.repair ?? 0))} min={0} max={100} step={1} value={behind.repair ?? 0} title="Takes the color of the old background out of the edges" onChange={repair => set({ repair }, 'repair')} onCommit={finish} />
      {behind.with === 'own' && <p className="edit-hint">Color the person and the background apart under Colors. A picture, text or shape can stand behind the person: choose it, then Layout.</p>}
      {behind.with === 'below' && <p className="edit-hint">Put a picture or video on a track below this one.</p>}
      {!missing && outline?.model && job?.state !== 'making' && <button type="button" className="text-button" title={`Uses ${outline.model}. Choose another model in the Record settings`}
        onClick={() => void makeOutline(media.path, spans, { afresh: true }).catch(() => {})}>Outline again</button>}
    </>}
  </fieldset>
}

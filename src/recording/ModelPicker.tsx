import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownToLine, ChevronDown, Gauge, LoaderCircle, X } from 'lucide-react'
import { Choice } from './parts'
import { megabytes, rank, speed, USE_CASES, type ModelInfo, type UseCase, type useCutoutModels } from './cutout'

type Models = ReturnType<typeof useCutoutModels>

const DOTS = [1, 2, 3, 4, 5]
function Rating({ label, value }: { label: string; value: number }) {
  return <span className="rec-dots" role="img" aria-label={`${label}: ${value} out of 5`}>{DOTS.map(dot => <i key={dot} className={dot <= value ? 'on' : undefined} />)}</span>
}

/** The model a camera on automatic uses: the same rule the engine follows. */
export function automatic(models: Models['overview']) {
  if (!models) return ''
  const order = [models.chosen, models.recommended, 'balanced', 'fast']
  return order.find(id => models.models.find(model => model.id === id)?.installed) ?? ''
}

/**
 * Compares the background models for this computer, so the choice can be an informed one.
 * The model that suits this computer best comes first, and a model under a copyleft licence is
 * marked as an optional download.
 */
export function ModelPicker({ models, value, onChoose, onClose }: {
  models: Models
  /** The chosen model's id, or empty for automatic. */
  value: string; onChoose: (id: string) => void; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [use, setUse] = useState<UseCase>('wall')
  const [more, setMore] = useState(false)
  const { overview, progress, problem, timings, timing } = models
  useEffect(() => { dialog.current?.showModal() }, [])
  const busy = progress !== null
  const ranked = overview ? rank(overview, use) : []
  const shown = more ? ranked : ranked.slice(0, 3)
  const using = value || automatic(overview)
  const anyInstalled = ranked.some(model => model.installed)

  const action = (model: ModelInfo) => {
    if (progress?.id === model.id) return <div className="rec-pick-progress" role="status">
      <span className="thin-bar"><i style={{ width: `${progress.percent ?? 0}%` }} /></span>
      <small>{progress.text}</small>
      <button type="button" className="ui-button" onClick={models.cancel}>Cancel</button>
    </div>
    if (model.installed) return <div className="rec-pick-actions">
      {using === model.id
        ? <b className="rec-pick-use"><i aria-hidden="true" /> In use</b>
        : <button type="button" className="ui-button on" disabled={busy} onClick={() => onChoose(model.id)}>Use this model</button>}
      <button type="button" className="ui-link" disabled={busy || using === model.id} title={using === model.id ? 'Choose another model first' : undefined} onClick={() => void models.remove(model.id)}>Remove</button>
    </div>
    return <button type="button" className="ui-button" disabled={busy || !overview?.supported} onClick={() => void models.install(model.id)}>
      <ArrowDownToLine size={14} /> Download {megabytes(model.bytes + (overview && !overview.runtimeInstalled ? overview.runtimeBytes : 0))}</button>
  }

  return createPortal(<dialog ref={dialog} className="rec-ask rec-picker" aria-labelledby="picker-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id="picker-title">Background model for</h2>
      <Choice label="Use" inline bare value={use} onChange={setUse} options={USE_CASES.map(item => ({ value: item.id, label: item.label }))} />
      <i />
      <button type="button" className="ui-icon" aria-label="Close" disabled={busy} onClick={onClose}><X size={16} /></button>
    </header>
    {!overview ? <p role="status"><LoaderCircle size={14} className="spin" /> Looking at this computer…</p> : !overview.supported
      ? <p role="alert">Background removal isn’t available on this computer yet.</p>
      : <>
        <table className="rec-compare">
          <thead><tr><td />{shown.map((model, at) => <th key={model.id} scope="col" className={at === 0 ? 'first' : undefined}>
            <small className={`tag${model.copyleft ? ' optional' : ''}${model.id !== overview.recommended && !model.copyleft ? ' none' : ''}`}>{model.id === overview.recommended ? 'Recommended' : model.copyleft ? 'Optional download' : 'Other'}</small>
            <b>{model.name}</b><span>{model.tagline}</span></th>)}</tr></thead>
          <tbody>
            <tr><th scope="row">Speed on this PC</th>{shown.map((model, at) => {
              const result = speed(model, overview, timings[model.id])
              return <td key={model.id} className={at === 0 ? 'first' : undefined} title={result.detail}><b className={`tone-${result.tone}`}>{result.label}</b><small>{result.detail}</small></td>
            })}</tr>
            <tr><th scope="row">Steady, no flicker</th>{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}><Rating label="Steadiness" value={model.steadiness} /></td>)}</tr>
            <tr><th scope="row">Clean edges</th>{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}><Rating label="Edges" value={model.edges} /></td>)}</tr>
            <tr><th scope="row">Hair and fine detail</th>{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}><Rating label="Fine detail" value={model.hair} /></td>)}</tr>
            <tr><th scope="row">Busy backgrounds</th>{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}><Rating label="Busy backgrounds" value={model.busy} /></td>)}</tr>
            <tr><th scope="row">Runs on</th>{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}>
              {model.gpu && overview.accelerator ? <>Any PC<small>Faster with {overview.accelerator === 'DirectML' ? 'a graphics card' : 'this Mac’s graphics'}</small></> : <>Processor<small>Any PC</small></>}</td>)}</tr>
            <tr><th scope="row">Licence</th>{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}>{model.licence}
              {model.copyleft && <small>Downloaded from its authors, never part of MiniVidCut</small>}</td>)}</tr>
            <tr className="actions"><td />{shown.map((model, at) => <td key={model.id} className={at === 0 ? 'first' : undefined}>{action(model)}</td>)}</tr>
          </tbody>
        </table>
        {ranked.length > 3 && <button type="button" className="rec-pick-more" onClick={() => setMore(open => !open)} aria-expanded={more}>
          {more ? 'Show fewer models' : `${ranked.length - 3} more models`}<ChevronDown size={14} aria-hidden="true" /></button>}
        <footer>
          <button type="button" className="ui-button" disabled={busy || timing || !anyInstalled} onClick={() => void models.measure()}
            title={anyInstalled ? 'Runs each downloaded model for a few seconds on this computer' : 'Download a model first'}>
            {timing ? <LoaderCircle size={14} className="spin" /> : <Gauge size={14} />} {timing ? 'Timing…' : 'Test on this PC'}</button>
          <small>{overview.cores} processor cores{overview.accelerator ? ` · ${overview.accelerated === false ? 'graphics card not usable' : overview.accelerator}` : ''}
            {!overview.runtimeInstalled && ` · the first download also adds the ${megabytes(overview.runtimeBytes)} engine that runs the models`}</small>
        </footer>
        {problem && <p role="alert" className="rec-pick-problem">{problem}</p>}
      </>}
  </dialog>, document.body)
}

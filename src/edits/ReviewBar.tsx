import { Check, Columns2, LoaderCircle, Pause, Play, Undo2, X } from 'lucide-react'
import { editDuration, type EditDocument } from '../edit-doc'
import type { Director } from '../useDirector'
import { durationText } from '../agent-tools/videos.ts'

/**
 * Changes waiting for the person's word, always in the same place above the request box: what they
 * do to the length, and keep or discard. Nothing reaches the saved edit before Keep.
 */
export function ReviewBar({ d, doc, keep }: { d: Director; doc: EditDocument; keep: () => void }) {
  const { run, playback: p } = d
  if (!run) return null
  const live = !!run.stream || !!run.ai?.live
  const [was, is] = [durationText(editDuration(doc)), durationText(editDuration(run.draft))]
  return <section className={`review-bar${live ? ' live' : ''}`} aria-label="Changes to review">
    <div className="review-head">
      {live && !run.paused ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <span className="review-dot" aria-hidden="true" />}
      <div role="status">
        <b>{run.before ? 'Showing your edit as it was' : run.paused ? 'Paused' : live ? 'Editing your video' : 'Ready for you to check'}</b>
        <small>{live ? `${run.step} change${run.step === 1 ? '' : 's'} so far` : run.label}{was === is ? '' : ` · ${was} → ${is}`}</small>
        {run.recipe?.beats && !run.beats && <small>No beat was found in the music, so the cuts follow the shots.</small>}
      </div>
      <div className="review-tools">
        {run.stream
          ? <button type="button" className="icon-button" aria-label={run.paused ? 'Go on' : 'Pause'} title={run.paused ? 'Go on' : 'Pause'} disabled={run.before} onClick={d.toggle}>{run.paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}</button>
          : <button type="button" className="icon-button" aria-label="Play the changes" title="Play the changes" disabled={run.before} onClick={() => { p.seek(run.frame?.at ?? 0); p.play() }}><Play size={14} aria-hidden="true" /></button>}
        <button type="button" className="icon-button" aria-label="Compare with before" aria-pressed={run.before} title={run.before ? 'Back to the new version' : 'See it as it was before'} disabled={run.ai?.live} onClick={d.compare}><Columns2 size={14} aria-hidden="true" /></button>
        {run.ai?.prior && !live && <button type="button" className="icon-button" aria-label="Take back the last request" title="Take back only the last request" disabled={run.before} onClick={() => d.back()}><Undo2 size={14} aria-hidden="true" /></button>}
      </div>
    </div>
    <div className="review-choice">
      <button type="button" className="review-keep" disabled={live || run.before} onClick={keep}><Check size={15} aria-hidden="true" /> Keep changes</button>
      <button type="button" className="review-drop" onClick={d.stop}><X size={15} aria-hidden="true" /> {run.stream ? 'Stop' : 'Discard'}</button>
    </div>
  </section>
}

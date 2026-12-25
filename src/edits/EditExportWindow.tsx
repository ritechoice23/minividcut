import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { X } from 'lucide-react'
import type { editCapabilities } from '../edit-capabilities.ts'
import { editDuration, type EditDocument } from '../edit-doc.ts'
import { LOUDNESS_OPTIONS, SIZE_OPTIONS } from '../edit-presets'
import { drawThumb, thumbFile } from '../edit-thumbnail'
import { isBusy, lastBatch, postProblems, uploadPercent } from '../edit-upload.ts'
import type { ExportStage } from '../export-state'
import type { Preferences } from '../preferences'
import { Choice } from '../ui/controls'
import { ExportButton } from './EditTitleBar'
import { clock, message } from './edits-format.ts'
import { PostStates, PostTo, useAccounts } from './PostAccounts'
import { PostWords, Thumbnails } from './PostParts'
import { choiceOf, choose, stopUploads, useUploads } from './upload-store.ts'
import type { EditExporter } from './useEditExport.ts'
import './post.css'

type Props = {
  doc: EditDocument
  time: number
  apply: (next: EditDocument, label: string, run?: string) => boolean
  exporter: EditExporter
  able: ReturnType<typeof editCapabilities>
  /** Why there is nothing to export now; empty when there is. */
  idle: string
  preferences: Preferences
  onPreferences: (next: Preferences) => void
}

/** Export at the end of the title bar, and the window it opens. */
export function EditExport(props: Props) {
  const percent = useUploads(state => uploadPercent(state.list))
  const { exporter } = props
  return <>
    <ExportButton exporting={exporter.exporting} posting={percent} able={props.able} idle={props.idle} onExport={() => exporter.show(true)} />
    {exporter.shown && (!props.idle || exporter.exporting) && <ExportWindow key={props.doc.id} {...props} />}
  </>
}

const making = (stage: ExportStage) => stage.stage === 'canceling' ? 'Canceling…' : stage.stage === 'finishing' ? 'Finishing the file…'
  : stage.stage === 'outlining' ? `Finding the person… ${stage.percent}%` : `Making the video… ${stage.percent}%`

function ExportWindow({ doc, time, apply, exporter, preferences, onPreferences }: Props) {
  const { exporting, purpose, ended } = exporter
  const { list, choices } = useUploads()
  const [said, say] = useState('')
  const [opened] = useState(() => Date.now())
  /** The post that was put aside to make another one. */
  const [aside, putAside] = useState('')
  const [now, setNow] = useState(() => Date.now())
  // A time that was fine when it was picked can run out while the window is open.
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(timer) }, [])
  const found = useAccounts(true)
  const choice = choiceOf(choices, doc.id)
  const chosen = found.accounts.filter(account => choice.accounts.includes(account.key))
  const problems = postProblems(doc, choice, found.accounts, now)
  const batch = lastBatch(list, doc.id)
  const busy = batch.some(isBusy)
  const follow = batch.length > 0 && batch[0].batch !== aside && (busy || batch[0].at >= opened || batch.some(upload => upload.state.is === 'failed'))
  const mine = !!exporting && purpose?.edit === doc.id
  const thumb = doc.thumbs?.find(entry => entry.id === choice.thumb) ?? doc.thumbs?.[0]
  const close = () => exporter.show(false)
  const set = (patch: Partial<Preferences>) => onPreferences({ ...preferences, ...patch })
  const stops = chosen.length > 0 && problems.find(problem => problem.stops)
  const post = () => {
    say('')
    // Checked again now, since the clock moves on.
    const stop = postProblems(doc, choice, chosen, Date.now()).find(problem => problem.stops)
    if (stop) { say(stop.text); return }
    putAside(batch[0]?.batch ?? '')
    const withPicture = thumb && chosen.some(account => account.destination === 'youtube')
    void exporter.post(doc, choice, chosen, async signal => {
      if (!withPicture) return undefined
      try { return (await thumbFile(await drawThumb(doc, thumb, signal))).bytes } catch (error) { throw signal.aborted ? error : Error(`The thumbnail could not be made: ${message(error)}`) }
    })
  }
  const saved = follow ? batch[0].path : ended?.edit === doc.id ? ended.path : undefined
  const wide = doc.format === 'landscape'
  const [long, side] = [Math.round(preferences.editResolution * 16 / 9 / 2) * 2, preferences.editResolution]
  const status = exporting ? making(exporting) : said || (follow ? `Saved to ${batch[0].path}` : ended?.edit === doc.id ? ended.text : `${clock(editDuration(doc))}, ${wide ? `${long} × ${side}` : `${side} × ${long}`}`)
  return <dialog className="export-window" aria-label={`Export ${doc.name}`} ref={node => { if (node && !node.open) node.showModal() }}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close() }}>
    <header><h2>Export “{doc.name}”</h2>
      <button type="button" className="icon-button" aria-label="Close" onClick={close}><X size={17} aria-hidden="true" /></button></header>
    <div className="post-columns">
      <div className="export-left">
        <Thumbnails doc={doc} time={time} apply={apply} say={say} picked={thumb?.id} pick={id => choose(doc.id, { thumb: id })} />
        <div className="export-file">
          <div className="post-pair">
            <Choice label="Size" value={preferences.editResolution} options={SIZE_OPTIONS} disabled={!!exporting} onChange={editResolution => set({ editResolution })} />
            <Choice label="Frames a second" value={preferences.editFps} options={[24, 30, 60].map(value => ({ value, label: String(value) }))} disabled={!!exporting} onChange={editFps => set({ editFps })} />
          </div>
          <Choice label="Loudness" value={preferences.editLoudness} options={[{ value: 0, label: 'As edited' }, ...LOUDNESS_OPTIONS]} disabled={!!exporting} onChange={editLoudness => set({ editLoudness })} />
        </div>
      </div>
      <PostWords doc={doc} apply={apply} say={say} problems={doc.post || chosen.length ? problems : []} />
      {mine && purpose?.post ? <section aria-label="Posting"><div className="post-head"><h3>Post to</h3></div>
        {chosen.map(account => <div key={account.key} className="post-to on"><b>{account.title}</b><small>Sent when the video is ready.</small></div>)}
        <p className="note">It goes out as it was when you pressed Post. You can close this window and keep editing.</p></section>
        : follow ? <PostStates batch={batch} list={list} services={found.services} startOver={() => putAside(batch[0].batch)} />
          : <PostTo doc={doc} choice={choice} list={list} found={found} say={say} />}
    </div>
    <footer>
      <p role="status" className={!exporting && !said && !follow && ended?.edit === doc.id && ended.bad ? 'bad' : undefined}>{status}</p>
      {exporting ? <><button type="button" className="button outline small" disabled={exporting.stage === 'canceling'} onClick={exporter.cancel}>Cancel export</button><button type="button" className="button primary small" onClick={close}>Keep editing</button></>
        : <>
          {saved && <button type="button" className="button outline small" onClick={() => void invoke('show_exported_video', { path: saved }).catch(error => say(message(error)))}>Show the file</button>}
          {follow ? <>
            {busy && <button type="button" className="button outline small" onClick={() => stopUploads(batch.map(upload => upload.id))}>Stop posting</button>}
            <button type="button" className="button primary small" onClick={close}>{busy ? 'Keep editing' : 'Done'}</button></>
            : <>
              <button type="button" className={`button small ${chosen.length ? 'outline' : 'primary'}`} disabled={!isTauri()} onClick={() => { say(''); void exporter.renderDraft(doc) }}>Save to computer</button>
              <button type="button" className={`button small ${chosen.length ? 'primary' : 'outline'}`} disabled={!chosen.length || !!stops} title={stops ? stops.text : undefined} onClick={post}>
                {chosen.length ? `Post to ${chosen.length} account${chosen.length === 1 ? '' : 's'}` : 'Choose an account'}</button></>}
        </>}
    </footer>
  </dialog>
}

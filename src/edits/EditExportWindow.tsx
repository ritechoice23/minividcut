import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { X } from 'lucide-react'
import type { editCapabilities } from '../edit-capabilities.ts'
import { editDuration, type EditDocument } from '../edit-doc.ts'
import { suggestThumb } from '../edit-post.ts'
import { SIZE_OPTIONS } from '../edit-presets'
import { drawThumb, thumbFile } from '../edit-thumbnail'
import { isBusy, lastBatch, postProblems, uploadPercent } from '../edit-upload.ts'
import type { ExportStage } from '../export-state'
import type { Preferences } from '../preferences'
import { DESTINATION_NAME } from '../publish'
import { Choice, Toggle } from '../ui/controls'
import { ExportButton } from './EditTitleBar'
import { clock, message } from './edits-format.ts'
import { PostStates, PostTo, useAccounts } from './PostAccounts'
import { PostWords, Thumbnail } from './PostParts'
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

const making = (stage: ExportStage) => stage.stage === 'canceling' ? 'Canceling…' : stage.stage === 'mastering' ? 'Finishing the sound…' : stage.stage === 'finishing' ? 'Finishing the file…'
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
  const chosen = !choice.on ? [] : found.accounts.filter(account => choice.accounts.includes(account.key))
  const problems = postProblems(doc, choice, found.accounts, now)
  const batch = lastBatch(list, doc.id)
  const busy = batch.some(isBusy)
  const follow = batch.length > 0 && batch[0].batch !== aside && (busy || batch[0].at >= opened || batch.some(upload => upload.state.is === 'failed'))
  const mine = !!exporting && purpose?.edit === doc.id
  const [suggested] = useState(() => suggestThumb(doc, time))
  const thumb = doc.thumbs?.find(entry => entry.id === choice.thumb) ?? doc.thumbs?.[0] ?? suggested
  const toYouTube = chosen.some(account => account.destination === 'youtube')
  const close = () => exporter.show(false)
  const set = (patch: Partial<Preferences>) => onPreferences({ ...preferences, ...patch })
  const stops = chosen.length > 0 && problems.find(problem => problem.stops)
  const post = () => {
    say('')
    // Checked again now, since the clock moves on.
    const stop = postProblems(doc, choice, chosen, Date.now()).find(problem => problem.stops)
    if (stop) { say(stop.text); return }
    putAside(batch[0]?.batch ?? '')
    void exporter.post(doc, choice, chosen, async signal => {
      if (!thumb || !toYouTube) return undefined
      try { return (await thumbFile(await drawThumb(doc, thumb, signal))).bytes } catch (error) {
        if (signal.aborted) throw error
        // One that was only suggested does not hold the video back; YouTube then picks its own.
        if (thumb === suggested) return undefined
        throw Error(`The thumbnail could not be made: ${message(error)}`)
      }
    })
  }
  const switchOn = (on: boolean) => choose(doc.id, { on, ...(on && !choice.accounts.length && found.accounts.length === 1 && { accounts: [found.accounts[0].key] }) })
  const saved = follow ? batch[0].path : ended?.edit === doc.id ? ended.path : undefined
  const wide = doc.format === 'landscape'
  const [long, side] = [Math.round(preferences.editResolution * 16 / 9 / 2) * 2, preferences.editResolution]
  const last = ended?.edit === doc.id ? ended : undefined
  const plan = stops ? stops.text : chosen.length ? 'A copy is saved in your Videos folder.' : choice.on && found.accounts.length ? 'Choose where to post it.' : `${clock(editDuration(doc))}, ${wide ? `${long} × ${side}` : `${side} × ${long}`}`
  const status = exporting ? making(exporting) : said || (follow ? `Saved to ${batch[0].path}` : last?.bad || (last && !chosen.length) ? last.text : plan)
  const places = new Set(chosen.map(account => account.destination))
  return <dialog className="export-window" aria-label={`Export ${doc.name}`} ref={node => { if (node && !node.open) node.showModal() }}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close() }}>
    <header><h2>Export “{doc.name}”</h2>
      <button type="button" className="icon-button" aria-label="Close" onClick={close}><X size={17} aria-hidden="true" /></button></header>
    <div className="export-body">
      {mine && purpose?.post ? <section aria-label="Posting"><div className="post-head"><h3>Posting</h3></div>
        {chosen.map(account => <div key={account.key} className="post-to on"><b>{account.title}</b><small>Sent when the video is ready.</small></div>)}
        <p className="note">It goes out as it was when you pressed the button. You can close this window and keep editing.</p></section>
        : follow ? <PostStates batch={batch} list={list} services={found.services} startOver={() => putAside(batch[0].batch)} />
          : <>
            <div className="post-pair">
              <Choice label="Size" value={preferences.editResolution} options={SIZE_OPTIONS} disabled={!!exporting} onChange={editResolution => set({ editResolution })} />
              <Choice label="Frames a second" value={preferences.editFps} options={[24, 30, 60].map(value => ({ value, label: String(value) }))} disabled={!!exporting} onChange={editFps => set({ editFps })} />
            </div>
            <Toggle label="Also post it online" on={choice.on} onChange={switchOn} />
            {choice.on && <PostTo doc={doc} choice={choice} list={list} found={found} say={say} />}
            {chosen.some(account => account.destination !== 'tiktok') && <PostWords doc={doc} apply={apply} preferences={preferences} />}
            {toYouTube && thumb && <Thumbnail doc={doc} thumb={thumb} apply={apply} say={say} pick={id => choose(doc.id, { thumb: id })} />}
          </>}
    </div>
    <footer>
      <p role="status" className={!exporting && !said && !follow && last?.bad ? 'bad' : undefined}>{status}</p>
      {exporting ? <><button type="button" className="button outline small" disabled={exporting.stage === 'canceling'} onClick={exporter.cancel}>Cancel export</button><button type="button" className="button primary small" onClick={close}>Keep editing</button></>
        : <>
          {saved && <button type="button" className="button outline small" onClick={() => void invoke('show_exported_video', { path: saved }).catch(error => say(message(error)))}>Show the file</button>}
          {follow ? <>
            {busy && <button type="button" className="button outline small" onClick={() => stopUploads(batch.map(upload => upload.id))}>Stop posting</button>}
            <button type="button" className="button primary small" onClick={close}>{busy ? 'Keep editing' : 'Done'}</button></>
            : <>
              <button type="button" className={`button small ${chosen.length ? 'outline' : 'primary'}`} disabled={!isTauri()} onClick={() => { say(''); void exporter.renderDraft(doc) }}>{chosen.length ? 'Only save' : 'Save to computer'}</button>
              {chosen.length > 0 && <button type="button" className="button small primary" disabled={!!stops} onClick={post}>
                {places.size === 1 ? `Save and post to ${DESTINATION_NAME[chosen[0].destination]}` : `Save and post to ${chosen.length} accounts`}</button>}</>}
        </>}
    </footer>
  </dialog>
}

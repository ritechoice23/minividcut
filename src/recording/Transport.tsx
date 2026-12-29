import { useCapture } from './capabilities'
import { useRef, useState } from 'react'
import {
  AlertTriangle, CircleCheck, Ellipsis, Film, Flag, FolderOpen, HardDriveDownload, LoaderCircle, Mic, Pause, Play, Plus, RotateCw, Scissors, Square, Timer, X,
} from 'lucide-react'
import { Choice, Menu } from './parts'
import { AudioSignal } from './AudioSignal'
import { UsageReadout } from './Usage'
import { bytesLabel, clockLabel, finishingEstimate, folderLabel, type Health } from './studio'
import type { Session } from './types'

export type TransportActions = {
  studioVoice: (track: number) => void
  mark: () => void; continueTake: () => void; start: () => void; stop: () => void; cancel: () => void; pause: (paused: boolean) => void; countdown: (seconds: number) => void
  chooseFolder: () => void; reveal: () => void; openInClips: () => void; edit: () => Promise<void>; dismiss: () => void
  recover: (id: string) => Promise<void>; discard: (id: string) => void
}

/** A take that was interrupted, with what can be done about it. */
function Interrupted({ session, actions }: { session: Session; actions: TransportActions }) {
  const [later, setLater] = useState<string[]>([])
  const [working, setWorking] = useState(false)
  const take = session.unfinished.find(item => !later.includes(item.id))
  if (!take || session.phase !== 'setup' || session.saved) return null
  return <div className="rec-card rec-dock warn" role="status">
    <AlertTriangle size={19} aria-hidden="true" />
    <div><b>“{take.name}” was interrupted</b>
      <small>{new Date(take.started * 1000).toLocaleString()} · about {clockLabel(take.seconds)} can be saved · {bytesLabel(take.bytes)}</small></div>
    <div className="rec-actions">
      <button type="button" className="ui-button primary" disabled={working} onClick={() => {
        setWorking(true)
        void actions.recover(take.id).finally(() => setWorking(false))
      }}>{working && <LoaderCircle size={15} className="spin" />} Recover</button>
      <button type="button" className="ui-button" disabled={working} onClick={() => setLater(items => [...items, take.id])}>Later</button>
      <button type="button" className="ui-button" disabled={working} onClick={() => actions.discard(take.id)}>Discard…</button>
    </div>
  </div>
}

function Result({ session: { saved, problem, phase }, actions, canStart }: { session: Session; actions: TransportActions; canStart: boolean }) {
  const [opening, setOpening] = useState(false)
  const dismiss = <button type="button" className="ui-icon" aria-label="Dismiss" title="Dismiss" onClick={actions.dismiss}><X size={16} /></button>
  if (problem) return <div className="rec-card rec-dock bad" role="alert"><AlertTriangle size={19} aria-hidden="true" />
    <div><b>Something needs your attention</b><small>{problem}</small></div>{dismiss}</div>
  if (!saved || phase !== 'setup') return null
  return <div className={`rec-card rec-dock rec-result${saved.note ? ' warn' : ''}`} role="status">
    {saved.note ? <AlertTriangle size={19} /> : <CircleCheck size={19} />}
    <div><b title={saved.name}>{saved.name}</b>
      <small>{clockLabel(saved.duration)} · {bytesLabel(saved.bytes)} · {saved.width} × {saved.height}{saved.marks.length > 0 && ` · ${saved.marks.length} ${saved.marks.length === 1 ? 'moment' : 'moments'}`}</small>
      {saved.note && <small className="note">{saved.note}</small>}</div>
    <div className="rec-actions">
      <button type="button" className="ui-button primary" title={saved.marks.length ? 'Each moment opens as its own clip' : undefined} onClick={actions.openInClips}><Scissors size={15} /> Open in Clips</button>
      <button type="button" className="ui-button" disabled={opening} title={saved.marks.length ? 'Opens in Edits, with a marker at each moment' : 'Opens in Edits'} onClick={() => {
        setOpening(true)
        void actions.edit().finally(() => setOpening(false))
      }}>{opening ? <LoaderCircle size={15} className="spin" /> : <Film size={15} />} Edit video</button>
      <button type="button" className="ui-button folder" aria-label="Open folder" title="Open folder" onClick={actions.reveal}><FolderOpen size={16} /></button>
      <Menu label="More for this recording" className="ui-icon" items={[
        { label: 'Improve voice…', icon: <Mic size={15} />, detail: 'Cleans up the voice in a copy', run: () => actions.studioVoice(0) },
        ...canStart ? [
          { label: 'Continue', icon: <RotateCw size={15} />, detail: 'Add more to this recording', run: actions.continueTake },
          { label: 'New recording', icon: <Plus size={15} />, detail: 'Start a separate file', run: actions.start },
        ] : [],
      ]}><Ellipsis size={16} /></Menu>
    </div>{dismiss}</div>
}

/** What is left to encode once recording stops. The file is whole only when this reaches the end. */
function Saving({ session: { phase, canceling, progress, output } }: { session: Session }) {
  const peak = useRef(0)
  if (phase !== 'finalizing' || canceling) { peak.current = 0; return null }
  peak.current = Math.max(peak.current, progress.waiting)
  const estimate = finishingEstimate(peak.current, progress.waiting, output.fps)
  const known = estimate.known
  const percent = estimate.known ? estimate.percent : 0
  return <div className="rec-card rec-dock saving" role="status">
    <LoaderCircle size={19} className="spin" aria-hidden="true" />
    <div><b>{known ? `Finishing your recording · ${percent}%` : 'Finishing your recording…'}</b>
      <small>{known ? `${clockLabel(estimate.known ? estimate.left : 0)} of video still to encode. Keep the app open.` : 'Closing the file. Keep the app open.'}</small>
      <span className={`rec-dock-bar${known ? '' : ' unknown'}`} role="progressbar" aria-label="Finishing the recording" aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? percent : undefined}>
        <i style={known ? { width: `${percent}%` } : undefined} /></span></div>
  </div>
}

export function Transport({ session, status, countdown, canStart, actions }: {
  session: Session; status: Health; countdown: number; canStart: boolean; actions: TransportActions
}) {
  const capture = useCapture()!
  const { phase, progress, output, free } = session
  const active = phase === 'recording' || phase === 'paused'
  const setup = phase === 'setup'
  const icon = status.tone !== 'good' ? <AlertTriangle size={19} /> : active ? <HardDriveDownload size={19} />
    : phase === 'finalizing' || phase === 'preparing' ? <LoaderCircle size={19} className="spin" /> : <CircleCheck size={19} />
  return <>
    <footer className="rec-footer" data-menu="transport">
      <Interrupted session={session} actions={actions} />
      <Result session={session} actions={actions} canStart={canStart} />
      <Saving session={session} />
      <div className={`rec-status ${status.tone}${active ? ' active' : ''}`}>{icon}
        <div><b role="status" title={status.text}>{status.text}</b>
          <small><button type="button" title={`${setup ? 'Change where recordings are saved' : 'Open the folder'}: ${output.folder}`}
            aria-label={`${setup ? 'Change folder' : 'Open folder'}, ${folderLabel(output.folder)}`} onClick={setup ? actions.chooseFolder : actions.reveal}>
            <FolderOpen size={13} aria-hidden="true" /><span>{folderLabel(output.folder)}</span></button>
            <span>{active ? `${bytesLabel(progress.bytes)} saved` : free === null ? 'Not available' : `${bytesLabel(free)} free`}</span></small></div></div>
      <div className="rec-transport">
        <time className="rec-clock" aria-label="Recorded time">{clockLabel(active || phase === 'finalizing' ? progress.seconds : 0)}</time>
        {active && <button type="button" className="ui-button rec-mark" aria-label={session.marks.length ? `Mark this moment, ${session.marks.length} so far` : 'Mark this moment'} title={capture.globalKeys ? "Mark this moment (M, or Ctrl + Shift + F10 from any app)" : "Mark this moment (M)"} onClick={actions.mark}>
          <Flag size={16} /><em>Mark</em>{session.marks.length > 0 && <span key={session.marks.length}>{session.marks.length}</span>}</button>}
        {active && <button type="button" className="ui-button rec-pause" aria-label={phase === 'recording' ? 'Pause' : 'Resume'} title={phase === 'recording' ? 'Pause' : 'Resume'} onClick={() => actions.pause(phase === 'recording')}>
          {phase === 'recording' ? <><Pause size={16} /><em>Pause</em></> : <><Play size={16} /><em>Resume</em></>}</button>}
        {active ? <button type="button" className="rec-record red" title={capture.globalKeys ? "Ctrl + Shift + F9 works from any app" : "Stop and save"} onClick={actions.stop}><Square size={16} /> Stop & save</button>
          : phase === 'countdown' ? <button type="button" className="rec-record red" onClick={actions.stop}><X size={16} /> Cancel</button>
            : <button type="button" className="rec-record" disabled={!setup || !canStart} onClick={actions.start}>
              {setup ? <><span className="rec-dot" /> Start recording</> : <><LoaderCircle size={16} className="spin" /> {session.canceling ? 'Canceling…' : phase === 'finalizing' ? 'Saving…' : 'Getting ready…'}</>}
</button>}
        {active && <button type="button" className="ui-button rec-cancel" aria-label="Cancel recording" title="Cancel without saving" onClick={actions.cancel}><X size={16} /><em>Cancel</em></button>}
        {setup && <span className="rec-timer"><Timer size={16} aria-hidden="true" />
          <Choice inline label="Countdown before recording" title="Countdown before recording" value={countdown} onChange={actions.countdown}
            options={[{ value: 0, label: 'Off' }, { value: 3, label: '3s' }, { value: 5, label: '5s' }]} /></span>}
      </div>
      <div className="rec-metrics">
        <AudioSignal sources={session.sources} />
        <UsageReadout usage={progress.usage} output={output} late={progress.late} waiting={progress.waiting} encoder={progress.encoder} />
      </div>
    </footer>
  </>
}

import { useCapture } from './capabilities'
import { useState } from 'react'
import {
  AlertTriangle, CircleCheck, Flag, FolderOpen, HardDriveDownload, LoaderCircle, Pause, Play, Scissors, Square, Timer, X,
} from 'lucide-react'
import { Choice } from './parts'
import { UsageReadout } from './Usage'
import { bytesLabel, clockLabel, folderLabel, type Health } from './studio'
import type { Session } from './types'

export type TransportActions = {
  studioVoice: (track: number) => void
  mark: () => void; continueTake: () => void; start: () => void; stop: () => void; pause: (paused: boolean) => void; countdown: (seconds: number) => void
  chooseFolder: () => void; reveal: () => void; openInClips: () => void; dismiss: () => void
  recover: (id: string) => Promise<void>; discard: (id: string) => void
}

/** A take that was interrupted, with what can be done about it. */
function Interrupted({ session, actions }: { session: Session; actions: TransportActions }) {
  const [later, setLater] = useState<string[]>([])
  const [working, setWorking] = useState(false)
  const take = session.unfinished.find(item => !later.includes(item.id))
  if (!take || session.phase !== 'setup' || session.saved) return null
  return <div className="rec-card warn" role="status">
    <AlertTriangle size={19} aria-hidden="true" />
    <div><b>“{take.name}” was interrupted</b>
      <small>{new Date(take.started * 1000).toLocaleString()} · about {clockLabel(take.seconds)} can be saved · {bytesLabel(take.bytes)}</small></div>
    <button type="button" className="rec-button primary" disabled={working} onClick={() => {
      setWorking(true)
      void actions.recover(take.id).finally(() => setWorking(false))
    }}>{working && <LoaderCircle size={15} className="spin" />} Recover</button>
    <button type="button" className="rec-button" disabled={working} onClick={() => setLater(items => [...items, take.id])}>Keep for later</button>
    <button type="button" className="rec-button" disabled={working} onClick={() => actions.discard(take.id)}>Discard…</button>
  </div>
}

function Result({ session: { saved, problem, phase }, actions, canStart }: { session: Session; actions: TransportActions; canStart: boolean }) {
  const dismiss = <button type="button" className="rec-icon" aria-label="Dismiss" title="Dismiss" onClick={actions.dismiss}><X size={16} /></button>
  if (problem) return <div className="rec-card bad" role="alert"><AlertTriangle size={19} aria-hidden="true" />
    <div><b>Something needs your attention</b><small>{problem}</small></div>{dismiss}</div>
  if (!saved || phase !== 'setup') return null
  return <div className={`rec-card rec-result${saved.note ? ' warn' : ''}`} role="status">
    {saved.note ? <AlertTriangle size={19} /> : <CircleCheck size={19} />}
    <div><b title={saved.name}>{saved.name}</b>
      <small>{clockLabel(saved.duration)} · {bytesLabel(saved.bytes)} · {saved.width} × {saved.height}{saved.marks.length > 0 && ` · ${saved.marks.length} ${saved.marks.length === 1 ? 'moment' : 'moments'}`}</small>
      {saved.note && <small className="note">{saved.note}</small>}</div>
    <button type="button" className="rec-button primary" title={saved.marks.length ? 'Each moment opens as its own clip' : undefined} onClick={actions.openInClips}><Scissors size={15} /> Open in Clips</button>
    <button type="button" className="rec-button" onClick={() => actions.studioVoice(0)}>Studio voice…</button>
    <button type="button" className="rec-button" onClick={actions.reveal}>Open folder</button>
    <button type="button" className="rec-button" disabled={!canStart} title="Save a longer copy and keep this file" onClick={actions.continueTake}>Continue recording</button>
    <button type="button" className="rec-button" disabled={!canStart} title="Start a separate file with the current setup" onClick={actions.start}>Start new recording</button>{dismiss}</div>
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
    <Interrupted session={session} actions={actions} />
    <Result session={session} actions={actions} canStart={canStart} />
    <footer className="rec-footer" data-menu="transport">
      <div className="rec-place"><FolderOpen size={21} aria-hidden="true" />
        <div><b title={output.folder}>{folderLabel(output.folder)}</b>
          <small>{free === null ? 'Not available' : `${bytesLabel(free)} free`}　·　<button type="button" onClick={setup ? actions.chooseFolder : actions.reveal}>{setup ? 'Change folder' : 'Open folder'}</button></small></div></div>
      <div className="rec-transport">
        <time className="rec-clock" aria-label="Recorded time">{clockLabel(active || phase === 'finalizing' ? progress.seconds : 0)}</time>
        {active && <button type="button" className="rec-button rec-mark" title={capture.globalKeys ? "Mark this moment (M, or Ctrl + Shift + F10 from any app)" : "Mark this moment (M)"} onClick={actions.mark}>
          <Flag size={16} /> Mark{session.marks.length > 0 && <span key={session.marks.length}>{session.marks.length}</span>}</button>}
        {active && <button type="button" className="rec-button" onClick={() => actions.pause(phase === 'recording')}>
          {phase === 'recording' ? <><Pause size={16} /> Pause</> : <><Play size={16} /> Resume</>}</button>}
        {active ? <button type="button" className="rec-record red" title={capture.globalKeys ? "Ctrl + Shift + F9 works from any app" : "Stop and save"} onClick={actions.stop}><Square size={16} /> Stop & save</button>
          : phase === 'countdown' ? <button type="button" className="rec-record red" onClick={actions.stop}><X size={16} /> Cancel</button>
            : <button type="button" className="rec-record" disabled={!setup || !canStart} onClick={actions.start}>
              {setup ? <><span className="rec-dot" /> Start recording</> : <><LoaderCircle size={16} className="spin" /> {phase === 'finalizing' ? 'Saving…' : 'Getting ready…'}</>}</button>}
        {setup && <span className="rec-timer"><Timer size={16} aria-hidden="true" />
          <Choice inline label="Countdown before recording" title="Countdown before recording" value={countdown} onChange={actions.countdown}
            options={[{ value: 0, label: 'Off' }, { value: 3, label: '3s' }, { value: 5, label: '5s' }]} /></span>}
      </div>
      <i />
      <UsageReadout usage={progress.usage} output={output} late={progress.late} waiting={progress.waiting} encoder={progress.encoder} />
      <div className={`rec-status ${status.tone}${active ? ' active' : ''}`} role="status">{icon}
        <span>{status.text}{active && status.tone === 'good' ? `　·　${bytesLabel(progress.bytes)}` : ''}</span></div>
    </footer>
  </>
}

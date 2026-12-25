import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Mic, Square } from 'lucide-react'
import { addMedia, type EditDocument } from '../edit-doc.ts'
import { askLine, besideLine, dropLine, placeLine, saidIt, takeSpan } from '../edit-lines.ts'
import type { Line } from '../edit-line-type.ts'
import { loudnessSteps } from '../hearing'
import { phrases, spokenWords } from '../agent-tools/speech.ts'
import { relisten } from '../agent-tools/sources.ts'
import { useVoiceTake } from '../voice-take'
import type { MediaInfo } from './edit-store.ts'
import { clock, message } from './edits-format.ts'

type Apply = (next: EditDocument, label: string) => boolean

/** The lines that wait to be recorded, each with its words and a record button. */
export function VoiceLines({ doc, apply }: { doc: EditDocument; apply: Apply }) {
  const [after, setAfter] = useState('')
  if (!doc.lines?.length && !after) return null
  return <section className="voice-lines" aria-label="Lines to record">
    {doc.lines?.map(line => <LineCard key={line.id} doc={doc} line={line} apply={apply} done={setAfter} />)}
    {after && <p className="edit-hint" role="status">{after} <button type="button" className="text-button" onClick={() => setAfter('')}>OK</button></p>}
  </section>
}

function LineCard({ doc, line, apply, done }: { doc: EditDocument; line: Line; apply: Apply; done: (text: string) => void }) {
  const voice = useVoiceTake()
  const latest = useRef(doc)
  latest.current = doc
  const [player, setPlayer] = useState('')
  useEffect(() => {
    if (!voice.take) { setPlayer(''); return }
    const url = URL.createObjectURL(voice.take)
    setPlayer(url)
    return () => URL.revokeObjectURL(url)
  }, [voice.take])
  const use = async (path: string) => {
    const info = await invoke<MediaInfo>('probe_media', { path })
    const span = takeSpan(await loudnessSteps(info), info.duration)
    const loudness = (path: string, start: number, seconds: number) => invoke<number | null>('edit_loudness', { path, start, seconds }).catch(() => null)
    const beside = besideLine(latest.current, line)
    const [mine, theirs] = await Promise.all([loudness(path, span.from, Math.max(0.5, span.length)), beside ? loudness(beside.media.path, beside.start, beside.seconds) : null])
    const placed = placeLine(latest.current, line.id, info, { ...span, gain: mine !== null && theirs !== null ? theirs - mine : 0 })
    if (!apply(placed.doc, 'Record a line')) throw Error('It could not be placed now. The take is kept here, so try again.')
    const long = placed.over > 0.25 ? `It runs ${placed.over.toFixed(1)} s over the words that follow. Say it a little faster, or move what follows.` : ''
    done(long || 'Your line is in the video.')
    // Checked afterwards, so that nobody waits for it. Without a speech model there is no check.
    const file = addMedia(placed.doc, info)?.doc.media.find(media => media.path === path)
    if (file) void relisten(file, span.from, Math.min(30, span.length)).then(heard => {
      if (heard.trim() && !saidIt(line.text, heard)) done([`I heard “${heard.trim().slice(0, 160)}”. If that is not what you said, undo and record it again.`, long].filter(Boolean).join(' '))
    }).catch(() => {})
  }
  return <div className="voice-line">
    <small>{line.until === undefined ? `Record a line for ${clock(line.at)}` : `Record again: ${clock(line.at)} to ${clock(line.until)}`}</small>
    <p>“{line.text}”</p>
    {voice.recording && <meter max={255} value={voice.level} aria-label="Microphone level" />}
    {player && <audio controls src={player} aria-label="Your take" />}
    <div className="edit-actions">
      {voice.recording ? <button type="button" className="button primary small" onClick={voice.stop}><Square size={13} aria-hidden="true" /> Stop</button>
        : voice.take ? <><button type="button" className="button primary small" disabled={voice.saving} onClick={() => void voice.accept(use)}>{voice.saving ? 'Placing it…' : 'Use take'}</button>
          <button type="button" className="button outline small" disabled={voice.saving} onClick={() => void voice.start()}>Record again</button></>
          : <><button type="button" className="button primary small" onClick={() => void voice.start()}><Mic size={13} aria-hidden="true" /> Record</button>
            <button type="button" className="button outline small" onClick={() => apply(dropLine(doc, line.id), 'Skip a line')}>Skip</button></>}
    </div>
    {voice.status && <small role="status">{voice.status}</small>}
  </div>
}

/** Offers to record the sentence under the playhead again, with its words ready to correct. */
export function SayAgain({ doc, time, apply }: { doc: EditDocument; time: number; apply: Apply }) {
  const all = phrases(spokenWords(doc))
  const phrase = all.find(entry => time >= entry.start - 0.05 && time < entry.end + 0.05) ?? all.find(entry => entry.start >= time)
  const heard = phrase?.words.map(word => word.text.trim()).join(' ') ?? ''
  const [text, setText] = useState(heard)
  const [why, say] = useState('')
  useEffect(() => { setText(heard); say('') }, [heard, phrase?.start])
  if (!phrase) return null
  return <details className="say-again"><summary>Say a line again</summary>
    <label>What is said at {clock(phrase.start)}. Correct it if needed.<textarea rows={3} value={text} onChange={event => setText(event.target.value)} /></label>
    <button type="button" className="button outline small" disabled={!text.trim()} onClick={() => { try { say(''); apply(askLine(doc, { text, at: phrase.start, until: phrase.end }), 'Record a line again') } catch (error) { say(message(error)) } }}>Record this line</button>
    {why && <small role="alert">{why}</small>}
  </details>
}

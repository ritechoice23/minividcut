import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, FileDown, FileUp, Trash2 } from 'lucide-react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import type { CaptionCue } from '../captions'
import { isClip, setMediaTranscript, sourceToTimeline, timelineToSource, type EditDocument, type Media } from '../edit-doc'
import { dropLine, replaceWords } from '../edit-words'
import { FindReplace, type Finder } from '../FindReplace'
import { findWords } from '../replace-words'
import { parseSubtitles, toAss, toSrt } from '../subtitles'
import { brokenText, cardOf, ROW, showLineAs, shownLines, writeBroken } from '../styles/caption-lines'
import { LineCard, type LineCardActions } from '../styles/LineCard'
import { changeMoment, type Cards, type Moment } from '../styles/moments'
import { Choice, Menu } from '../ui/controls'
import { message } from './edits-format.ts'

const at = (seconds: number) => `${Math.floor(seconds / 60)}:${(Math.floor(seconds * 10) / 10 % 60).toFixed(1).padStart(4, '0')}`
const spokenWords = (cue: CaptionCue) => cue.words?.length ? cue.words : cue.text.split(/\s+/).map(text => ({ text }))

type LineActions = LineCardActions & { write: (line: number, text: string) => void; picked: (line: number, from: number, to: number) => void; drop: (line: number) => void; seek: (time: number) => void }

/** One caption line. Kept as it is while others change, since a long video has hundreds. */
const Line = memo(function Line({ line, text, start, here, moment, card, cards, on }: { cards?: Cards; line: number; text: string; start: number | undefined; here: boolean; moment?: Moment; card: string; on: LineActions }) {
  return <li className={here ? 'here' : undefined} aria-current={here || undefined}>
    <div className="caption-line-head">
      {start === undefined ? <span title="This part of the recording is not on the timeline">Not in the video</span>
        : <button type="button" title="Go to this line" aria-label={`Go to ${at(start)}`} onClick={() => on.seek(start)}>{at(start)}</button>}
      <button type="button" className="icon-button" title="Remove this line. The sound stays" aria-label={`Remove line ${line + 1}`} onClick={() => on.drop(line)}><Trash2 size={13} aria-hidden="true" /></button>
    </div>
    <textarea key={text} aria-label={`Caption line ${line + 1}`} defaultValue={text} rows={Math.max(2, text.split('\n').length)} maxLength={260} title="Enter starts a new caption, Shift+Enter a new row inside it. Ctrl+Enter saves"
      onSelect={event => on.picked(line, event.currentTarget.selectionStart, event.currentTarget.selectionEnd)}
      onBlur={event => { if (event.target.value.trim()) on.write(line, event.target.value); else event.target.value = text }}
      onKeyDown={event => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.currentTarget.blur() }
        else if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); const field = event.currentTarget; field.setRangeText(` ${ROW} `, field.selectionStart, field.selectionEnd, 'end') }
        if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.value = text; event.currentTarget.blur() }
      }} />
    {start !== undefined && <LineCard line={line} moment={moment} words={card} cards={cards} on={on} />}
  </li>
})

/** Every caption line of a recording: read, correct, find and replace, and take from or save to a file. */
export function CaptionText({ doc, media, files, onMedia, time, commit, seek }: {
  doc: EditDocument
  media: Media
  /** The recordings with captions, when there is more than one to choose from. */
  files: Media[]
  onMedia: (id: string) => void
  time: number
  commit: (next: EditDocument) => void
  seek: (time: number) => void
}) {
  const [finder, seekWords] = useState<Finder>({ find: '', options: { whole: false } })
  const [note, say] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const language = media.language ?? ''
  const lines = media.translations?.find(entry => entry.language === language)?.cues ?? media.transcript
  const { find, options } = finder
  const searching = !!find.trim()

  const starts = useMemo(() => lines.map(cue => sourceToTimeline(doc, media.id, cue)[0]?.start), [doc, media.id, lines])
  const found = useMemo(() => findWords(lines.flatMap(spokenWords), find, options).length, [lines, find, options])
  const matching = useMemo(() => {
    if (!searching) return null
    // A phrase can run over two lines, so the words of all lines are searched together.
    const owner = lines.flatMap((cue, line) => spokenWords(cue).map(() => line))
    return new Set(findWords(lines.flatMap(spokenWords), find, options).flatMap(({ from, to }) => owner.slice(from, to + 1)))
  }, [lines, find, options, searching])

  const playing = doc.items.find(item => isClip(item) && item.media === media.id && time >= item.start && time < item.start + item.length)
  const moment = playing && isClip(playing) ? timelineToSource(playing, time) : -1
  const here = lines.findIndex(cue => moment >= cue.start && moment < cue.end)
  useEffect(() => {
    // The line being said stays in view, unless someone is typing or looking for something.
    if (here < 0 || searching || list.current?.contains(document.activeElement)) return
    const show = () => list.current?.querySelector('li.here')?.scrollIntoView({ block: 'nearest' })
    show()
    // Lines take their real height once they are near, which can push this one out again.
    const settle = requestAnimationFrame(show)
    return () => cancelAnimationFrame(settle)
  }, [here, searching])

  const picked = useRef({ line: -1, from: 0, to: 0 })
  const latest = useRef({ doc, commit, seek, media: media.id })
  latest.current = { doc, commit, seek, media: media.id }
  const on = useRef<LineActions>({
    write: (line, text) => { const now = latest.current; const next = writeBroken(now.doc, now.media, line, text); if (next !== now.doc) now.commit(next) },
    picked: (line, from, to) => { picked.current = { line, from, to } },
    as: (line, kind) => {
      const now = latest.current, cue = shownLines(now.doc, now.media)[line]
      if (!cue) return
      const { from, to } = picked.current.line === line ? picked.current : { from: 0, to: 0 }
      try { now.commit(showLineAs(now.doc, now.media, cue, kind, to > from ? [from, to] : undefined)); say('') } catch (error) { say(message(error)) }
    },
    change: (id, patch) => { const now = latest.current; now.commit(changeMoment(now.doc, id, patch)) },
    drop: line => { const now = latest.current; now.commit(dropLine(now.doc, now.media, line)) },
    seek: to => latest.current.seek(to),
  }).current

  const importFile = async () => {
    say('')
    try {
      if (!isTauri()) throw Error('Importing captions works in the desktop app.')
      const path = await open({ title: 'Choose a subtitle file', multiple: false, filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] })
      if (typeof path !== 'string') return
      const cues = parseSubtitles(path, await invoke<string>('edit_read_subtitles', { path }))
      if (!cues.length) throw Error('No subtitles were found in that file.')
      const inside = cues.filter(cue => cue.start < media.duration)
      const now = latest.current
      now.commit(setMediaTranscript(now.doc, media.id, inside))
      say(`Loaded ${inside.length} caption lines` + (cues.length > inside.length ? `; ${cues.length - inside.length} after the end of the recording were left out.` : '.'))
    } catch (error) { say(message(error)) }
  }
  const saveFile = async (format: 'srt' | 'ass') => {
    say('')
    try {
      if (!isTauri()) throw Error('Saving captions works in the desktop app.')
      const path = await save({ title: 'Save captions', defaultPath: media.name.replace(/\.[^.]+$/, '') + '.' + format, filters: [{ name: format === 'ass' ? 'Advanced SubStation' : 'SubRip', extensions: [format] }] })
      if (!path) return
      await invoke('edit_subtitles', { path, text: format === 'ass' ? toAss(lines, doc.format) : toSrt(lines) })
      say('Saved ' + path)
    } catch (error) { say(message(error)) }
  }

  return <div className="caption-text">
    {files.length > 1 && <Choice label="Recording" value={media.id} options={files.map(file => ({ value: file.id, label: file.name }))} onChange={onMedia} />}
    {!!media.translations?.length && <Choice label="Language" value={language} options={[{ value: '', label: 'Original' }, ...media.translations.map(entry => ({ value: entry.language, label: entry.language }))]}
      onChange={value => commit({ ...doc, media: doc.media.map(entry => entry.id === media.id ? { ...entry, language: value } : entry) })} />}
    {lines.length ? <>
      <div className="caption-find">
        <FindReplace finder={finder} onFinder={seekWords} found={found}
          onReplace={text => { const done = replaceWords(doc, find, text, { ...options, media: media.id }); if (done.count) commit(done.doc); return done.count }} />
        <Menu label="Import or save captions" className="icon-button" items={[
          { label: 'Import captions…', detail: 'SRT, VTT or ASS. Replaces these lines', icon: <FileUp size={15} />, run: () => void importFile() },
          { label: 'Save as SRT…', icon: <FileDown size={15} />, run: () => void saveFile('srt') },
          { label: 'Save as ASS…', icon: <FileDown size={15} />, run: () => void saveFile('ass') },
        ]}><Ellipsis size={16} aria-hidden="true" /></Menu>
      </div>
      {note && <p className="edit-hint" role="status">{note}</p>}
      <p className="edit-hint">Enter starts a new caption. Shift+Enter starts a new row inside it, shown as /.</p>
      <ol className="caption-lines" ref={list} aria-label="Caption lines">
        {lines.map((cue, line) => (!matching || matching.has(line)) &&
          <Line key={`${language}:${cue.start}:${line}`} line={line} text={brokenText(doc, media.id, cue)} start={starts[line]} here={line === here} {...cardOf(doc, media.id, cue)} cards={doc.cards} on={on} />)}
      </ol>
    </> : <>
      <p className="edit-hint">Nothing is written down yet. Right-click the clip and choose <b>Transcribe</b>, or bring in a subtitle file.</p>
      <button type="button" className="button outline small" onClick={() => void importFile()}><FileUp size={13} aria-hidden="true" /> Import captions…</button>
      {note && <p className="edit-hint" role="status">{note}</p>}
    </>}
  </div>
}

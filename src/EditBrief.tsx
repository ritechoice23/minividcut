import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Choice, Toggle } from './ui/controls'
import { cleanBrief, defaultBrief, MAX_NOTES, PACING_LABELS, type Brief } from './edit-brief'

const KEY = 'edits-brief'
const remembered = (): Brief => {
  try { return cleanBrief(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return defaultBrief() }
}

/**
 * What is in your head: the shape, the pace and a few words about the video, asked before the editor
 * opens. The files are chosen next and the assistant makes a first pass from this. It can be skipped.
 */
export function EditBrief({ assistant, adding, onStart, onSkip }: { assistant: boolean; adding: boolean; onStart: (brief: Brief | null) => void; onSkip: () => void }) {
  const [brief, setBrief] = useState(remembered)
  const change = (next: Partial<Brief>) => setBrief(current => ({ ...current, ...next }))
  const start = () => {
    const clean = cleanBrief(brief)
    try { localStorage.setItem(KEY, JSON.stringify(clean)) } catch { /* a preference only */ }
    onStart(clean)
  }
  return (
    <div className="edit-brief">
      <Choice label="Frame shape" value={brief.format} options={[{ value: 'portrait', label: 'Tall 9:16 (TikTok, Reels, Shorts)' }, { value: 'landscape', label: 'Wide 16:9 (YouTube)' }]} onChange={value => change({ format: value as Brief['format'] })} />
      {assistant && <>
        <Choice label="Pace" value={brief.pacing} options={(Object.keys(PACING_LABELS) as Brief['pacing'][]).map(value => ({ value, label: PACING_LABELS[value] }))} onChange={value => change({ pacing: value as Brief['pacing'] })} />
        <Toggle label="Cut dead air and repeated takes" on={brief.tighten} onChange={tighten => change({ tighten })} />
        <Toggle label="Add captions" on={brief.captions} onChange={captions => change({ captions })} />
        <label className="edit-brief-notes">What is in your head?
          <textarea rows={3} maxLength={MAX_NOTES} value={brief.notes} placeholder="For example: a warm travel recap, calm music, end on the sunset shot" onChange={event => change({ notes: event.target.value })} />
        </label>
      </>}
      <div className="tab-empty-actions">
        <button type="button" className="button primary" disabled={adding} onClick={start}><Sparkles size={15} aria-hidden="true" /> {assistant ? 'Choose videos and make a first pass' : 'Choose videos'}</button>
        <button type="button" className="button outline" onClick={() => onStart(null)}>Choose videos, no first pass</button>
        <button type="button" className="button outline" onClick={onSkip}>Start empty</button>
      </div>
    </div>
  )
}

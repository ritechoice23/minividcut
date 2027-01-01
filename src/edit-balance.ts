// Whether the music of an edit leaves room for the voices, told from the loudness of each as exported.

import { editDuration, findItem, isTimed, mediaById, trackWords, type EditDocument } from './edit-doc.ts'
import { compileMix, setProps } from './edit-render.ts'
import type { Range } from './clip'

/** Measured by the app every `step` seconds, in dB. -100 is silence. */
export type MixReport = { step: number; voice: number[]; music: number[]; peak: number }
/** A line of speech, with how loud it is and how far the music stays under it. */
export type SpokenPart = Range & { voice: number; music: number; gap: number }
export type Balance = { parts: SpokenPart[]; close: SpokenPart[]; peak: number }

/** Music nearer to a voice than this makes it hard to follow. */
export const CLOSE = 10
/** Where music is brought when it is too close. */
export const COMFORTABLE = 15
const SILENT = -70
/** Words this near to each other are one line. */
const JOIN = 0.8

type Mix = ReturnType<typeof compileMix>
/** The sounds of an edit in two groups: recordings somebody speaks in, and everything else. */
export function voicesAndMusic(doc: EditDocument): { voice: Mix; music: Mix; length: number } {
  const speaks = new Set(doc.items.filter(isTimed).filter(item => mediaById(doc, item.media)?.transcript.length).map(item => item.id))
  const mix = compileMix(doc)
  return { voice: mix.filter(sound => speaks.has(sound.id)), music: mix.filter(sound => !speaks.has(sound.id)), length: editDuration(doc) }
}

const mean = (levels: readonly number[]) => levels.length ? 10 * Math.log10(levels.reduce((sum, level) => sum + 10 ** (level / 10), 0) / levels.length) : -100

function lines(doc: EditDocument): Range[] {
  const words = doc.tracks.filter(track => !track.muted).flatMap(track => trackWords(doc, track.id)).sort((a, b) => a.start - b.start)
  const out: Range[] = []
  for (const word of words) {
    const last = out.at(-1)
    // A long talk is judged in stretches, so that one loud bar of music is not lost in it.
    if (last && word.start - last.end < JOIN && word.end - last.start < 12) last.end = Math.max(last.end, word.end)
    else out.push({ start: word.start, end: word.end })
  }
  return out
}

export function balanceOf(doc: EditDocument, report: MixReport): Balance {
  const parts = lines(doc).flatMap(({ start, end }) => {
    const [from, to] = [Math.floor(start / report.step), Math.max(Math.floor(start / report.step) + 1, Math.ceil(end / report.step))]
    const [voice, music] = [mean(report.voice.slice(from, to)), mean(report.music.slice(from, to))]
    return voice > SILENT && music > SILENT ? [{ start, end, voice, music, gap: voice - music }] : []
  })
  return { parts, close: parts.filter(part => part.gap < CLOSE), peak: report.peak }
}

/** Lets music dip further under the lines it is too close to. The voices and the music between the lines stay as they are. */
export function balanceMusic(doc: EditDocument, balance: Balance): EditDocument {
  const { music } = voicesAndMusic(doc)
  return music.reduce((next, { id, start, length }) => {
    const under = balance.close.filter(part => part.start < start + length && part.end > start)
    const props = findItem(next, id)?.props
    if (!under.length) return next
    const missing = COMFORTABLE - Math.min(...under.map(part => part.gap))
    const now = props?.duck ? props.duckLevel ?? -12 : 0
    return setProps(next, id, { duck: true, duckLevel: Math.max(-40, Math.round(now - missing)) })
  }, doc)
}

const sec = (value: number) => `${value.toFixed(1)}s`
/** The result in words, for the assistant. */
export function writeBalance({ parts, close, peak }: Balance, mastered = false): string {
  // A master brings the whole mix to its level before it catches peaks, so nothing has to be turned down for it.
  const over = peak > 0 && !mastered ? `\nThe loudest moment is ${peak.toFixed(1)} dB over full level. The export holds that back, which can sound squashed; turn the loudest item down by about that much.` : ''
  if (!parts.length) return `Nothing plays under speech, so there is no balance to measure.${over}`
  const line = (part: SpokenPart) => `${sec(part.start)}-${sec(part.end)}: voice ${Math.round(part.voice)} dB, music ${Math.round(part.music)} dB, ${Math.round(part.gap)} dB apart${part.gap < CLOSE ? ' (too close)' : ''}`
  return [
    close.length ? `Music is too close to the voice in ${close.length} of ${parts.length} spoken stretches. It should be at least ${CLOSE} dB quieter; balance-music brings it to about ${COMFORTABLE}.` : `The voice stays clear of the music in all ${parts.length} spoken stretches that have music.`,
    ...[...close, ...parts.filter(part => !close.includes(part))].slice(0, 40).map(line),
  ].join('\n') + over
}

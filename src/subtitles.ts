// Reading and writing subtitle files: SubRip (.srt), WebVTT (.vtt) and Advanced SubStation (.ass).

import type { CaptionCue } from './captions.ts'

export const MAX_SUBTITLE_CUES = 4000
const MAX_CUE_TEXT = 400

const clean = (raw: string) =>
  // Cut first: the patterns below rescan from every opening mark when no closing mark follows.
  raw
    .slice(0, 2000)
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\[Nn]/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CUE_TEXT)

/** Seconds from 00:01:02,500 or 01:02.500 or 1:02:03.45. */
function seconds(stamp: string): number | null {
  const match = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(stamp)
  if (!match) return null
  const fraction = match[4] ? Number('0.' + match[4]) : 0
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + fraction
}

function finish(cues: CaptionCue[]): CaptionCue[] {
  return cues
    .filter(cue => cue.text && Number.isFinite(cue.start) && cue.end > cue.start && cue.start >= 0)
    .sort((a, b) => a.start - b.start)
    .slice(0, MAX_SUBTITLE_CUES)
    .map(cue => ({ start: Math.round(cue.start * 1000) / 1000, end: Math.round(cue.end * 1000) / 1000, text: cue.text }))
}

/** SubRip and WebVTT share a shape: blocks of a timing line followed by the words. */
export function parseSrt(input: string): CaptionCue[] {
  const cues: CaptionCue[] = []
  for (const block of input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n').map(line => line.trimEnd())
    const at = lines.findIndex(line => line.includes('-->'))
    if (at < 0 || /^NOTE\b/.test(lines[0] ?? '')) continue
    const [from, rest = ''] = lines[at].split('-->')
    const start = seconds(from)
    const end = seconds(rest.trim().split(/\s+/)[0] ?? '')
    if (start === null || end === null) continue
    cues.push({ start, end, text: clean(lines.slice(at + 1).join(' ')) })
  }
  return finish(cues)
}

/** The dialogue lines of an ASS or SSA script. */
export function parseAss(input: string): CaptionCue[] {
  const cues: CaptionCue[] = []
  let inEvents = false
  let fields: string[] = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
  for (const raw of input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue }
    if (!inEvents) continue
    const format = /^format\s*:\s*(.*)$/i.exec(line)
    if (format) { fields = format[1].split(',').map(name => name.trim().toLowerCase()); continue }
    const dialogue = /^dialogue\s*:\s*(.*)$/i.exec(line)
    if (!dialogue) continue
    const parts = dialogue[1].split(',')
    const last = fields.length - 1
    const values = [...parts.slice(0, last), parts.slice(last).join(',')]
    const start = seconds(values[fields.indexOf('start')] ?? '')
    const end = seconds(values[fields.indexOf('end')] ?? '')
    if (start === null || end === null) continue
    cues.push({ start, end, text: clean(values[fields.indexOf('text')] ?? '') })
  }
  return finish(cues)
}

/** Reads a subtitle file by its extension; anything else is read as SubRip, which is the most common. */
export function parseSubtitles(name: string, input: string): CaptionCue[] {
  return /\.(ass|ssa)$/i.test(name) || /^\s*\[Script Info\]/i.test(input) ? parseAss(input) : parseSrt(input)
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')
export function srtStamp(time: number) {
  const ms = Math.round(time * 1000)
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`
}
export function toSrt(cues: readonly Pick<CaptionCue, 'start' | 'end' | 'text'>[]): string {
  return cues.map((cue, i) => [i + 1, `${srtStamp(cue.start)} --> ${srtStamp(cue.end)}`, cue.text, ''].join('\n')).join('\n')
}

/** WebVTT: a header, then the same blocks as SubRip with a full stop in the time. */
export function toVtt(cues: readonly Pick<CaptionCue, 'start' | 'end' | 'text'>[]): string {
  const stamp = (time: number) => srtStamp(time).replace(',', '.')
  return 'WEBVTT\n\n' + cues.map(cue => `${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}\n`).join('\n')
}

function assStamp(time: number) {
  const cs = Math.round(time * 100)
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`
}
/** An ASS script sized for the edit's frame, one white-on-black-outline line per cue. */
export function toAss(cues: readonly Pick<CaptionCue, 'start' | 'end' | 'text'>[], format: 'portrait' | 'landscape' = 'portrait'): string {
  const [width, height] = format === 'portrait' ? [1080, 1920] : [1920, 1080]
  const size = Math.round(height * 0.04)
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${width}`, `PlayResY: ${height}`, 'WrapStyle: 0', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Arial,${size},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,${Math.round(width * 0.05)},${Math.round(width * 0.05)},${Math.round(height * 0.1)},1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...cues.map(cue => `Dialogue: 0,${assStamp(cue.start)},${assStamp(cue.end)},Default,,0,0,0,,${cue.text.replace(/[{}]/g, '').replace(/\r?\n/g, '\\N')}`), '',
  ].join('\n')
}

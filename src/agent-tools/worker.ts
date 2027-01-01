// Carries out the assistant's tool calls on a draft, one at a time. Every change is checked,
// shown at once and answered with what really changed. The saved edit is never touched.

import { setKeyframes } from '../edit-motion-actions.ts'
import { channelOf } from '../edit-keys.ts'
import { settleMotion } from '../edit-motion.ts'
import { actionById, describeCall, runAction, targetTrack, timelineSummary, type Args } from '../edit-actions.ts'
import { findElements } from '../edit-find-elements.ts'
import { checkPost } from '../edit-post.ts'
import { detectBeats } from '../edit-analysis.ts'
import { validate, type Pin } from '../edit-director.ts'
import { sourceEnd, timelineAt } from '../edit-time.ts'
import { editDuration, isClip, mediaById, prependHook, setMediaTranscript, type ClipItem, type EditDocument, type Media } from '../edit-doc.ts'
import { bRoll, type Pairing } from '../edit-sequence.ts'
import { isFiller, MOMENT, wordsIn } from '../tighten.ts'
import { breathOf, songsIn, touches, without } from '../listening.ts'
import type { Range } from '../clip'
import { checkEdit, checkFootage, isAdvice } from './check.ts'
import { aboutBrand, BRAND } from '../brand.ts'
import { balanceMusic, writeBalance, type Balance } from '../edit-balance.ts'
import { writeMaster, type MasterReport } from '../edit-master.ts'
import type { HandoffFile } from '../edit-handoff.ts'
import { addEndCard, addLogo, addSound, fadeItems, soundingParts, type BrandFiles, type EndCard, type FoundTrack } from './extras.ts'
import type { Heard } from './hear.ts'
import { LOOK_TOOLS, READ_TOOLS, readArgs, SHOT_TOOL, toolList, WINDOW_TOOL } from './catalog.ts'
import { addFootage, arrange, centerSpeaker, copyLook, itemOf, lineUp, matchVolume, switchCamera, type Face } from './moves.ts'
import { writeColour, type Colour } from './picture.ts'
import { receipt } from './receipt.ts'
import { levelsOf, loudnessOver, quietestMoment, quietParts, songParts, soundOffset, STEP, stretchOf, type Sounds } from './sound.ts'
import { MAX_VIDEOS, type MadeVideo } from './videos.ts'
import { findStyle } from '../edit-styles.ts'
import type { Measured } from '../grade/match.ts'
import { withColorFile } from '../grade/color-file.ts'
import type { TableUse } from '../grade/table.ts'
import { isVerse, breakLines, scriptureToCheck } from '../styles/moments.ts'
import { outsideSafe } from '../styles/place.ts'
import { cutAround, findRetakes, joinSpans, removeRanges, sameWords, sourceOf, spanOf, spokenWords, writeWords, type Reading, type Spoken, type WordSpan } from './speech.ts'

export type Step = { id: string; label: string; detail: string; doc: EditDocument }
export type Answer = { text: string; images?: string[]; error?: boolean }
export type SoundKind = 'music' | 'effect'
export type Helpers = {
  /** Loudness of a media every 20 ms, or nothing when it cannot be measured. */
  sound: (media: string) => Promise<Uint8Array | undefined>
  /** Where notes are held in a media, three bytes a second, or nothing when that cannot be measured. */
  notes?: (media: string) => Promise<Uint8Array | undefined>
  /** Pictures of the draft; left out when the person does not allow them. */
  look?: (doc: EditDocument, times: number[]) => Promise<{ times: number[]; images: string[] }>
  /** One sheet of small stills, of the draft or of one file in its own time. */
  board?: (doc: EditDocument, media: string | undefined, times: number[], loud: number[][]) => Promise<{ times: number[]; image?: string }>
  /** Grades shots so that faces look as measured, or as in another shot. */
  match?: (doc: EditDocument, items: string[], target: Measured | string) => Promise<{ doc: EditDocument; noFace: string[] }>
  /** Reads a ready-made color file from the computer. */
  colorFile?: (path: string) => Promise<TableUse>
  /** Measures the finished sound on each kind of device. */
  master?: (doc: EditDocument) => Promise<MasterReport>
  /** Keeps the look of an edit as a style of the person. */
  saveStyle?: (doc: EditDocument, name: string) => Promise<string>
  colour?: (doc: EditDocument, clip: ClipItem) => Promise<Colour>
  /** Where the face mostly is in a clip, or nothing when none is seen often enough. */
  face?: (doc: EditDocument, clip: ClipItem) => Promise<Face | null>
  /** How loud a file is where the edit uses it, in LUFS; nothing when it is silent. */
  loudness?: (doc: EditDocument, media: string) => Promise<number | null>
  /** How loud voices and music are in the mix an export would make. */
  balance?: (doc: EditDocument) => Promise<Balance>
  /** Waits for the people whose background is removed to be outlined; says so when that is not done. */
  outline?: (doc: EditDocument) => Promise<string>
  /** A thumbnail of the edit as a small picture. */
  thumbnail?: (doc: EditDocument, id: string) => Promise<string>
  /** Where something can be seen in the files of an edit, in words; left out without a model for it. */
  shots?: (media: readonly Media[], what: string, most: number) => Promise<string>
  /** Which unused footage looks like which line that is said. */
  pairings?: (doc: EditDocument) => Promise<Pairing[]>
  /** What the window shows, in words. */
  screen?: () => string
  /** A picture of the window; left out when the person does not allow it. */
  window?: () => Promise<string>
  /** Shows the draft. False means the person has taken over the preview. */
  show: (draft: EditDocument) => boolean
  stopped: () => boolean
  remember: (note: string, everywhere: boolean) => void
  forget?: (everywhere: boolean) => void
  /** Writes down what is said in a file; how far it is when that takes longer than one answer may. */
  hear?: (file: Media) => Promise<Heard>
  /** The logo and backdrop of MiniVidCut, as files an edit can hold. */
  brand?: () => Promise<BrandFiles>
  findMusic?: (words: string, kind: SoundKind, page: number) => Promise<{ tracks: FoundTrack[]; more: boolean }>
  /** Downloads a found track, unless it is here already. */
  getMusic?: (id: string, kind: SoundKind) => Promise<HandoffFile>
  /** What is heard in a stretch of a file, without looking at what was heard before. */
  relisten?: (file: Media, start: number, seconds: number) => Promise<string>
  /** Whether the finished draft can be exported for the person. */
  canExport?: boolean
  /** Saves a draft as a video of its own, next to the open edit. */
  save?: (draft: EditDocument, name: string) => Promise<{ id: string; name: string }>
}

export const MAX_TOOL_CALLS = 200
/** For a request that makes several videos, each of which takes about as many steps as one. */
export const MAX_SERIES_CALLS = 700
const WARN_BEFORE = 30
/** Pictures sent for one request, at most. */
export const MAX_LOOKS = 48
const TAKEN = 'The person is working on this preview now, so nothing more can be changed. Stop here and say briefly what you did.'
const READS = new Set([...READ_TOOLS, ...LOOK_TOOLS, WINDOW_TOOL, SHOT_TOOL].map(tool => tool.name))
const sec = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)}s`

export function createWorker({ base, time, selection, pins, helpers, planning = false, known, most = MAX_TOOL_CALLS, missing = [], stills = MAX_LOOKS }: {
  /** The edit to start from. Until the first change this is read afresh, since a transcript may still finish. */
  base: () => EditDocument
  time: number
  selection: readonly string[]
  pins: readonly Pin[]
  helpers: Helpers
  /** Only look and answer with a plan; every change is refused. */
  planning?: boolean
  /** The words as last read in the request before, which still hold while nothing has moved. */
  known?: Reading
  /** Steps this request may take. */
  most?: number
  /** Files of the edit that are gone from the disk. */
  missing?: readonly string[]
  /** Pictures it may be sent. */
  stills?: number
}) {
  const tools = new Map(toolList(!!helpers.look, !!helpers.window, !!helpers.shots).map(tool => [tool.name, tool]))
  let start: EditDocument | undefined
  let steps: Step[] = []
  let videos: MadeVideo[] = []
  /** The draft whose mistakes were shown instead of saving it, so asking again saves it as it is. */
  let warned: EditDocument | undefined
  let made = 0
  let calls = 0
  let looks = 0
  let taken = false
  let exporting = false
  let reading = known
  let checked: EditDocument | undefined
  let last = { key: '', doc: undefined as EditDocument | undefined }
  let failure = { key: '', times: 0 }
  const sounds = new Map<string, Uint8Array>()
  const now = () => steps.at(-1)?.doc ?? start ?? base()

  /** Measures whatever footage of the edit has not been measured yet. */
  async function listen(doc: EditDocument, only?: readonly string[]): Promise<Sounds> {
    const wanted = new Set(only ?? doc.items.filter(isClip).filter(clip => !clip.props?.muted).map(clip => clip.media))
    for (const media of wanted) {
      if (sounds.has(media)) continue
      const steps = await helpers.sound(media)
      if (steps) sounds.set(media, steps)
    }
    return sounds
  }

  const songsOf = new Map<string, { words: Media['transcript']; songs: Range[] }>()
  /** Where people sing or music leads, as the edit plays now. */
  async function songs(doc: EditDocument): Promise<Range[]> {
    for (const id of new Set(doc.items.filter(isClip).filter(clip => !clip.props?.muted).map(clip => clip.media))) {
      const words = mediaById(doc, id)?.transcript ?? []
      if (songsOf.get(id)?.words === words) continue
      const notes = await helpers.notes?.(id)
      if (notes) songsOf.set(id, { words, songs: songsIn(notes, wordsIn(words, { start: 0, end: Infinity })) })
    }
    return songParts(doc, new Map([...songsOf].map(([id, known]) => [id, known.songs])))
  }
  /** Says so when a cut goes through a song instead of around it or past it. */
  function brokenSongs(sung: readonly Range[], cuts: readonly Range[]): string {
    const broken = sung.filter(song => {
      const gone = cuts.reduce((sum, cut) => sum + Math.max(0, Math.min(cut.end, song.end) - Math.max(cut.start, song.start)), 0)
      return gone > 0.3 && gone < song.end - song.start - 1
    })
    return broken.length ? `This cut into singing or music, which was at ${broken.slice(0, 8).map(song => `${sec(song.start)}-${sec(song.end)}`).join(', ')}. Unless that was asked for, step back, and keep the song whole or take all of it out.` : ''
  }

  const lost = (doc: EditDocument) => missing.flatMap(id => doc.items.some(item => 'media' in item && item.media === id) ? [`The file ${mediaById(doc, id)?.name ?? id} is gone from the disk, so its parts will be missing. Only the person can find it again, on the Media tab.`] : [])

  const words = (): Spoken[] => {
    if (!reading) throw Error('Use read-words first, then name words by their number.')
    const doc = now()
    const same = spokenWords(doc, reading.words[0]?.track)
    if (!sameWords(reading.words, same)) throw Error('The words have moved since you read them. Use read-words again; the numbers are new.')
    return reading.words
  }

  /** Puts the edges of a cut where they are heard least, and says when no quiet spot was near. */
  function place(doc: EditDocument, all: readonly Spoken[], from: number, to: number): { range: Range; loud: boolean } {
    const planned = cutAround(all, from, to, editDuration(doc))
    const track = all[from].track
    const range = {
      start: quietestMoment(doc, sounds, track, planned.cut.start, planned.from),
      end: quietestMoment(doc, sounds, track, planned.cut.end, planned.to),
    }
    const loudAt = (at: number, word?: Spoken) => {
      const source = word && sourceOf(doc, { ...word, start: at - 0.01, end: at + 0.01 })
      const heard = source && sounds.get(source.media)
      return !!heard?.length && heard[Math.floor(source!.start / STEP)] > levelsOf(heard).speech * 0.6
    }
    return { range, loud: loudAt(range.start, all[from]) || loudAt(range.end, all[to]) }
  }

  /** An edge that would fall inside a word moves to the quiet beside it; any other stays exactly where it was put. */
  function offWord(doc: EditDocument, all: readonly Spoken[], time: number): number {
    const at = all.findIndex(word => word.start < time - 0.04 && word.end > time + 0.04)
    if (at < 0) return time
    const word = all[at]
    const before = time - word.start <= word.end - time
    const [edge, search] = before
      ? [word.start, { start: Math.max(all[at - 1]?.end ?? 0, word.start - 0.2), end: word.start }]
      : [word.end, { start: word.end, end: Math.min(all[at + 1]?.start ?? editDuration(doc), word.end + 0.2) }]
    return search.end > search.start ? quietestMoment(doc, sounds, word.track, edge, search) : edge
  }

  function balanceOf(doc: EditDocument): Promise<Balance> {
    if (!helpers.balance) throw Error('The sound cannot be measured here.')
    if (lost(doc).length) throw Error(`The sound cannot be mixed. ${lost(doc).join(' ')}`)
    return helpers.balance(doc)
  }

  function trackId(doc: EditDocument, given: unknown) {
    return given === undefined ? undefined : targetTrack(doc, { track: given as string })!.id
  }

  // ------------------------------------------------------------------- looking

  async function read(name: string, args: Record<string, unknown>): Promise<Answer> {
    const doc = now()
    const range = { start: (args.from as number) ?? 0, end: (args.to as number) ?? Infinity }
    if (name === 'read-edit') {
      const part = range.start > 0 || range.end < Infinity
      const seen = part ? { ...doc, items: doc.items.filter(item => item.start < range.end && item.start + item.length > range.start) } : doc
      const text = timelineSummary({ doc: seen, time, selection })
      const lines = text.split('\n')
      const cut = lines.length > 260 ? `${lines.slice(0, 260).join('\n')}\n(${lines.length - 260} more lines. Read it in parts with from and to.)` : text
      return { text: part ? `Only items between ${sec(range.start)} and ${sec(Math.min(range.end, editDuration(doc)))}; the whole edit is ${sec(editDuration(doc))} long. Scene numbers are for this part only, so use ids.\n${cut}` : cut }
    }
    if (name === 'find-element') {
      const found = findElements((args.words as string | undefined) ?? '')
      if (!found.length) return { text: 'Nothing fits. Without words it lists everything.' }
      return { text: ['Graphics', 'Shapes'].flatMap(tab => { const list = found.filter(entry => entry.tab === tab); return list.length ? [`${tab}:`, ...list.map(entry => `- ${entry.name} (${entry.group})${entry.parts.length ? `, parts: ${entry.parts.join(', ')}` : ''}`)] : [] }).join('\n') }
    }
    if (name === 'read-item') return { text: (args.items as string[]).slice(0, 40).map(id => JSON.stringify(itemOf(doc, id))).join('\n') }
    if (name === 'read-words') {
      const all = spokenWords(doc, trackId(doc, args.track))
      if (!all.length) return { text: 'No words are known for what is on the timeline. Either nobody speaks or it has not been transcribed yet; transcribe finds out.' }
      reading = { number: (reading?.number ?? 0) + 1, words: all }
      const [heard, sung] = [await listen(doc), await songs(doc)]
      const fills = { song: 'singing or music', silence: 'silence', sound: 'something is heard: laughter, crying, clapping, music or noise', unknown: 'something may play here' }
      const { text, next } = writeWords(all, range, sung, gap => fills[stretchOf(doc, heard, sung, gap)])
      return { text: `${all.length} words, #0 to #${all.length - 1}. Edit is ${sec(editDuration(doc))} long.${sung.length ? ' ♪ marks words that are sung or lie in a song.' : ''}\n${text || '(no words in that range)'}${next === undefined ? '' : `\n(More from ${sec(next)}.)`}` }
    }
    if (name === 'read-footage') {
      const media = mediaById(doc, args.media as string)
      if (!media) throw Error(`There is no media ${args.media}.`)
      const cues = media.transcript.filter(cue => cue.end > range.start && cue.start < range.end)
      const lines = cues.slice(0, 400).map(cue => `${cue.start.toFixed(1)}-${cue.end.toFixed(1)} ${cue.text.replace(/\s+/g, ' ').trim()}`)
      return { text: `${media.id} "${media.name}", ${media.kind}, ${sec(media.duration)}.\n${lines.join('\n') || '(no words known; transcribe finds out what is said)'}${cues.length > 400 ? `\n(More from ${cues[400].start.toFixed(1)}s.)` : ''}` }
    }
    if (name === 'read-sound') {
      const { parts, unsure } = quietParts(doc, await listen(doc), (args.least as number) ?? 0.6)
      const sung = await songs(doc)
      const noisy = unsure.length ? `\nCannot tell for ${unsure.join(', ')}: it has no sound, could not be measured, or something plays under the voice.` : ''
      return { text: `${parts.length} quiet stretches, ${sec(parts.reduce((sum, part) => sum + part.end - part.start, 0))} in all.\n${parts.slice(0, 120).map(part => `${part.start.toFixed(2)}-${part.end.toFixed(2)}`).join(', ')}${noisy}${sung.length ? `\nSinging or music, to be kept whole: ${sung.slice(0, 60).map(song => `${sec(song.start)}-${sec(song.end)}`).join(', ')}.` : ''}` }
    }
    if (name === 'find-retakes') {
      const all = spokenWords(doc)
      reading = { number: (reading?.number ?? 0) + 1, words: all }
      const say = (line: { from: number; to: number; words: Spoken[] }) => `#${line.from}-#${line.to} “${line.words.map(word => word.text.trim()).join(' ')}”`
      const [repeats, sung] = [findRetakes(all), await songs(doc)]
      const found = repeats.filter(({ earlier, later }) => !touches(sung, earlier) && !touches(sung, later))
      const lyrics = repeats.length - found.length ? `\n${repeats.length - found.length} more repeats are lyrics in a song and are meant.` : ''
      return { text: found.length ? found.slice(0, 60).map(({ earlier, later }) => `Earlier ${say(earlier)}\n  said again ${say(later)}`).join('\n') + lyrics : 'No repeated sentences found. Restarts in other words are not found this way, so still read the words.' + lyrics }
    }
    if (name === 'find-beats') {
      const item = itemOf(doc, args.item as string)
      if (item.kind !== 'audio') throw Error(`${item.id} is not a sound.`)
      const heard = (await listen(doc, [item.media])).get(item.media)
      const beats = heard ? detectBeats([...heard], heard.length * STEP) : []
      const here = beats.map(beat => timelineAt(item, beat)).filter(beat => beat >= item.start && beat <= item.start + item.length)
      return { text: here.length ? here.slice(0, 400).map(beat => beat.toFixed(2)).join(', ') : 'No steady beat found.' }
    }
    if (name === 'find-shot') {
      const media = args.media === undefined ? doc.media : doc.media.filter(entry => entry.id === args.media)
      if (!media.length) throw Error(args.media === undefined ? 'This edit has no files yet.' : `There is no media ${args.media}.`)
      return { text: await helpers.shots!(media, args.what as string, (args.count as number) ?? 8) }
    }
    if (name === 'about-minividcut') return { text: aboutBrand() }
    if (name === 'find-music') {
      if (!helpers.findMusic) throw Error('The music library cannot be reached here.')
      const page = (args.page as number) ?? 1
      const { tracks, more } = await helpers.findMusic(args.words as string, (args.kind as SoundKind) ?? 'music', page)
      return { text: tracks.length ? `${tracks.slice(0, 40).map(track => `${track.id} "${track.title}"`).join('\n')}${more ? `\n(More on page ${page + 1}.)` : ''}\nYou only know the titles, so tell the person which one you used.` : 'Nothing was found. Try fewer or plainer words.' }
    }
    if (name === 'listen-again') return { text: await listenAgain(doc, range.start, Math.min(range.end, editDuration(doc))) }
    if (name === 'read-screen') return { text: helpers.screen?.() ?? 'The window cannot be read right now.' }
    if (name === 'look-at-window') return { text: 'The window now. File, project and account names in it are private: mention only what they asked about.', images: [await helpers.window!()] }
    if (name === 'measure-mix') return { text: writeBalance(await balanceOf(doc), !!doc.master) + (doc.master && helpers.master ? '\n' + writeMaster(await helpers.master(doc), doc.master.loudness) : '') }
    if (name === 'check-edit') {
      const all = [...checkEdit(doc, await listen(doc), args.target as number | undefined, await songs(doc)), ...await checkFootage(doc, helpers)]
      const problems = [...lost(doc), ...all.filter(problem => !isAdvice(problem)).map(problem => problem.text)]
      const advice = all.filter(isAdvice).map(problem => problem.text)
      checked = doc
      const verses = scriptureToCheck(doc)
      const edge = outsideSafe(doc)
      const list = (lines: string[]) => lines.slice(0, 40).map(line => `- ${line}`).join('\n')
      return { text: [
        problems.length ? `${problems.length} to look at:\n${list(problems)}` : 'No mistakes found.',
        ...(advice.length ? [`Worth a thought, but often fine as it is:\n${list(advice)}`] : []),
        ...(edge.length ? [`Reach past the safe area, where an app's own buttons can cover them: ${edge.slice(0, 20).map(item => item.id).join(', ')}`] : []),
        ...(verses.length ? [`Only the person can check these verses against their Bible. Name them in your answer:\n${list(verses.map(verse => `${sec(verse.at)} ${verse.reference || '(no reference)'}: “${verse.text}”`))}`] : []),
      ].join('\n') }
    }
    if (name === 'measure-colour') {
      if (!helpers.colour) throw Error('Colour cannot be measured here.')
      const lines: string[] = []
      for (const id of (args.items as string[]).slice(0, 40)) {
        const item = itemOf(doc, id)
        if (!isClip(item)) throw Error(`${id} is not a video clip.`)
        lines.push(writeColour(id, await helpers.colour(doc, item)))
      }
      return { text: `Levels go from 0 to 255; warmth is above 0 when warm and below when cool.\n${lines.join('\n')}` }
    }
    if (name === 'overview') {
      const media = args.media === undefined ? undefined : mediaById(doc, args.media as string)
      if (args.media !== undefined && !media) throw Error(`There is no media ${args.media}.`)
      const long = media ? media.kind === 'image' ? 0.1 : media.duration : editDuration(doc)
      const [from, to] = [range.start, Math.min(long, range.end)]
      if (to <= from) throw Error(`That is past the end; it is ${sec(long)} long.`)
      const count = media?.kind === 'image' ? 1 : (args.count as number) ?? 12
      if (looks + count > stills) throw Error(`Only ${stills - looks} more pictures can be sent for this request.`)
      const moments = Array.from({ length: count }, (_, at) => Math.min(long - 0.05, from + (to - from) * (at + 0.5) / count))
      const part = (to - from) / count
      const heard = media?.kind === 'image' ? sounds : await listen(doc, media ? [media.id] : undefined)
      const loud = moments.map(at => loudnessOver(doc, heard, { start: Math.max(0, at - part / 2), end: at + part / 2 }, 32, media?.id))
      const sheet = await helpers.board!(doc, media?.id, moments, loud)
      if (!sheet.image) throw Error('No picture could be drawn there.')
      looks += sheet.times.length
      return { text: `${media ? `${media.id} in its own time` : 'The edit'} at ${sheet.times.map(sec).join(', ')}, left to right, top to bottom.`, images: [sheet.image] }
    }
    const times = (args.times as number[]).map(at => Math.min(at, Math.max(0, editDuration(doc) - 0.05)))
    if (looks + times.length > stills) throw Error(`Only ${stills - looks} more pictures can be sent for this request.`)
    const waiting = await helpers.outline?.(doc)
    const seen = await helpers.look!(doc, times)
    looks += seen.images.length
    if (!seen.images.length) throw Error('No picture could be drawn there.')
    return { text: `${waiting ? `${waiting}\n` : ''}The edit, in this order, with what shows from top to bottom:\n${seen.times.map(at => `${sec(at)}: ${showing(doc, at) || 'nothing'}`).join('\n')}`, images: seen.images }
  }

  /** What a fresh listen hears in each piece of recording, next to the words that are known for it. */
  async function listenAgain(doc: EditDocument, from: number, to: number): Promise<string> {
    if (!helpers.relisten) throw Error('Nothing can be listened to here.')
    if (to - from < 0.3 || to - from > 30) throw Error('Give a stretch of the edit from 0.3 to 30 seconds long.')
    const parts = soundingParts(doc, from, to)
    if (!parts.length) throw Error('No recording can be heard there.')
    if (parts.length > 8) throw Error('That goes over more than 8 clips. Give a shorter stretch.')
    const heard = await listen(doc, [...new Set(parts.map(part => part.clip.media))])
    const lines: string[] = []
    for (const { clip, at, start, seconds } of parts) {
      if (helpers.stopped()) throw Error('This request was stopped.')
      const media = mediaById(doc, clip.media)!
      const fresh = await helpers.relisten(media, start, seconds)
      const known = wordsIn(media.transcript, { start, end: start + seconds }).map(word => word.text.trim()).join(' ')
      const levels = heard.get(clip.media)
      const loud = (time: number) => !!levels?.length && levels[Math.floor(time / STEP)] > levelsOf(levels).speech * 0.6
      const edges = [
        ...(Math.abs(at - clip.start) < 0.01 && loud(start) ? ['It begins in the middle of sound, so its first word may be clipped.'] : []),
        ...(Math.abs(start + seconds - sourceEnd(clip)) < 0.01 && loud(start + seconds - STEP) ? ['It ends in the middle of sound, so its last word may be clipped.'] : []),
      ]
      lines.push(`${clip.id} from ${sec(at)}: heard now “${fresh || '(no words)'}”. Known words: “${known || '(none)'}”.${edges.length ? ` ${edges.join(' ')}` : ''}`)
    }
    return `${lines.join('\n')}\nWhere the two differ, the words are unclear or cut. This is speech recognition, which can be wrong both times: it does not tell how a word was said.`
  }

  // ------------------------------------------------------------------ changing

  /** The next draft, what to call the step, and anything worth saying about it. */
  async function edit(name: string, args: Record<string, unknown>): Promise<{ doc: EditDocument; label: string; note?: string }> {
    const doc = now()
    const total = editDuration(doc)
    const range = { start: (args.from as number) ?? 0, end: Math.min(total, (args.to as number) ?? Infinity) }
    if (name === 'cut-words') {
      const all = words()
      const spans = joinSpans((args.cuts as WordSpan[]).map(span => spanOf(all, span)))
      await listen(doc)
      const cuts = spans.map(([from, to]) => place(doc, all, from, to))
      const loud = cuts.filter(cut => cut.loud).length
      const gone = spans.map(([from, to]) => all.slice(from, to + 1).map(word => word.text.trim()).join(' '))
      const next = removeRanges(doc, cuts.map(cut => cut.range))
      return {
        doc: next, label: gone.length === 1 ? `Cut “${gone[0].length > 40 ? `${gone[0].slice(0, 40)}…` : gone[0]}”` : `Cut ${gone.length} stretches of speech`,
        note: `Taken out: ${gone.slice(0, 20).map(text => `“${text.length > 160 ? `${text.slice(0, 80)} … ${text.slice(-60)}` : text}”`).join('; ')}.${loud ? `\n${loud} of the edges had no quiet moment near, so a neighbouring word may be clipped. Read the words there again.` : ''}\n${brokenSongs(await songs(doc), cuts.map(cut => cut.range))}`.trim(),
      }
    }
    if (name === 'cut-fillers') {
      const all = spokenWords(doc)
      if (!all.length) throw Error('No words are known here, so fillers cannot be found.')
      const sung = args.songs === true ? [] : await songs(doc)
      const hums = all.flatMap((word, at) => isFiller(word.text) && word.start >= range.start && word.end <= range.end ? [at] : [])
      const found = hums.filter(at => !touches(sung, all[at]))
      if (!found.length) throw Error(hums.length ? 'The only such sounds there are sung, so they stay.' : 'There are no filler sounds there.')
      await listen(doc)
      return { doc: removeRanges(doc, joinSpans(found.map(at => [at, at])).map(([from, to]) => place(doc, all, from, to).range)), label: `Cut ${found.length} filler sound${found.length === 1 ? '' : 's'}` }
    }
    if (name === 'cut-quiet') {
      const longer = (args.longer as number) ?? 0.7
      const least = (args.keep as number) ?? 0.25
      const stay = (args.leave as number[]) ?? []
      const sung = args.songs === true ? [] : await songs(doc)
      if (least >= longer) throw Error('“keep” must be less than “longer”.')
      const { parts, unsure } = quietParts(doc, await listen(doc), longer)
      const cuts = without(parts, sung).flatMap(part => {
        if (stay.some(at => at >= part.start - 0.3 && at <= part.end + 0.3)) return []
        // More of a long pause stays, unless a length was asked for, and the quiet beside a song always does.
        const plain = args.keep === undefined ? breathOf(part.end - part.start, least) : least
        const keep = touches(sung, part, 1) ? Math.max(MOMENT, plain) : plain
        const open = part.start <= 0.02 ? 0 : keep / 2
        const close = part.end >= total - 0.02 ? 0 : keep / 2
        const cut = { start: Math.max(range.start, part.start + (part.end >= total - 0.02 ? keep : open)), end: Math.min(range.end, part.end - (part.start <= 0.02 ? keep / 2 : close)) }
        return cut.end - cut.start >= 0.15 ? [cut] : []
      })
      const noisy = unsure.length ? `Could not tell for ${unsure.join(', ')}, so nothing was cut because of silence there.` : ''
      const spared = sung.length ? 'Singing and music were left whole.' : ''
      if (!cuts.length) throw Error(`There are no quiet stretches longer than ${longer}s there. ${noisy}`.trim())
      const removed = cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0)
      return { doc: removeRanges(doc, cuts), label: `Shorten ${cuts.length} pause${cuts.length === 1 ? '' : 's'}, ${sec(removed)} in all`, note: [noisy, spared].filter(Boolean).join(' ') }
    }
    if (name === 'open-with') {
      const all = words()
      const [from, to] = spanOf(all, args as unknown as WordSpan)
      await listen(doc)
      const [first, final] = [sourceOf(doc, all[from]), sourceOf(doc, all[to])]
      if (!first || !final || first.media !== final.media || final.end <= first.start || final.end - first.start > (all[to].end - all[from].start) * 4 + 1) throw Error('Those words do not come from one stretch of footage. Choose a shorter line.')
      const media = mediaById(doc, first.media)!
      const next = prependHook(doc, first.media, { start: Math.max(0, first.start - 0.05), end: Math.min(media.duration, final.end + 0.12) })
      return { doc: next, label: `Open with “${all.slice(from, to + 1).map(word => word.text.trim()).join(' ').slice(0, 50)}”` }
    }
    if (name === 'transcribe') {
      const media = mediaById(doc, args.media as string)
      if (!media) throw Error(`There is no media ${args.media}.`)
      if (media.kind === 'image') throw Error(`${media.name} is a picture, so nothing is said in it.`)
      if (media.transcript.length) throw Error(`The words of ${media.name} are already known. Use read-footage.`)
      if (missing.includes(media.id)) throw Error(`The file of ${media.name} cannot be found.`)
      if (!helpers.hear) throw Error('Speech cannot be transcribed here.')
      const heard = await helpers.hear(media)
      if ('fraction' in heard) throw Error(`Still listening to ${media.name}, ${Math.round(heard.fraction * 100)}% done. Nothing is wrong: call transcribe with ${media.id} again to go on waiting.`)
      if (!heard.cues) throw Error('The person did not want to download the speech model, so there is no transcript. Do not ask again.')
      if (!heard.cues.length) throw Error(`No speech was heard in ${media.name}.`)
      return { doc: setMediaTranscript(doc, media.id, heard.cues), label: `Transcribe ${media.name}`, note: `${heard.cues.length} lines. Read them with read-words or read-footage.` }
    }
    if (name === 'fix-words') {
      const all = words()
      const [from, to] = spanOf(all, args as unknown as WordSpan)
      return { doc: rewrite(doc, all, from, to, args.text as string), label: `Correct “${all.slice(from, to + 1).map(word => word.text.trim()).join(' ').slice(0, 40)}” to “${(args.text as string).slice(0, 40)}”` }
    }
    if (name === 'show-words-as') {
      const all = words()
      const [from, to] = spanOf(all, args as unknown as WordSpan)
      const { as, reference, shown, place } = args as Record<string, string | undefined>
      const next = runAction(name, { doc, time: 0, selection: [] }, { from: all[from].start, to: all[to].end, as: as!, ...(reference ? { reference } : {}), ...(shown ? { shown } : {}), ...(place ? { place } : {}) }).doc
      const said = all.slice(from, to + 1).map(word => word.text.trim()).join(' ')
      return { doc: next, label: as === 'normal' ? `Show “${said.slice(0, 40)}” as a caption` : `Show “${(shown ?? said).slice(0, 40)}” as a card`, ...(isVerse(as!, doc.cards) ? { note: `The card reads “${said}”${reference ? ` (${reference})` : ''}. At the end, ask the person to check it against their Bible.` } : {}) }
    }
    if (name === 'break-lines') {
      const all = words(), chosen = (args.words as number[]).map(number => all[number] ?? (() => { throw Error(`There is no word #${number}.`) })())
      return { doc: breakLines(doc, chosen.map(word => (word.start + word.end) / 2), args.join === true), label: args.join === true ? 'Join caption lines' : `Break ${chosen.length} caption line${chosen.length === 1 ? '' : 's'}` }
    }
    if (name === 'add-footage') {
      const media = mediaById(doc, args.media as string)
      return { doc: addFootage(doc, { media: args.media as string, at: args.at as number, from: (args.from as number) ?? 0, length: args.length as number, sound: args.sound === true }), label: `Show ${media?.name ?? args.media} at ${sec(args.at as number)}` }
    }
    if (name === 'set-keyframes') return { doc: setKeyframes(doc, itemOf(doc, args.item as string), args.property as string, args.keys as { at: number; value: string; ease?: string }[]), label: `Animate the ${channelOf(args.property as string)?.label.toLowerCase() ?? args.property}` }
    if (name === 'fade') return { doc: fadeItems(doc, args.items as string[], { in: args.in as number | undefined, out: args.out as number | undefined }), label: `Fade ${(args.items as string[]).length === 1 ? 'an item' : `${(args.items as string[]).length} items`}` }
    if (name === 'add-logo' || name === 'add-end-card') {
      if (!helpers.brand) throw Error('The logo cannot be reached here.')
      const files = await helpers.brand()
      if (name === 'add-logo') return { doc: addLogo(doc, files.logo, args as Parameters<typeof addLogo>[2]).doc, label: `Show the ${BRAND.name} logo` }
      return { doc: addEndCard(doc, files, args as EndCard), label: `Close with “${((args.title as string) ?? BRAND.name).slice(0, 40)}”` }
    }
    if (name === 'add-music') {
      if (!helpers.getMusic) throw Error('The music library cannot be reached here.')
      const kind = (args.kind as SoundKind) ?? 'music'
      const at = (args.at as number) ?? 0
      const file = await helpers.getMusic(args.track as string, kind)
      const music = kind === 'music'
      const length = (args.length as number) ?? (music ? total - at : file.duration)
      return {
        doc: addSound(doc, file, { at, length, volume: (args.volume as number) ?? (music ? -18 : -8), fadeIn: music ? 1 : 0, fadeOut: music ? 2 : 0, duck: music, loop: music }),
        label: `Add ${music ? 'the music' : 'the sound'} “${file.name.slice(0, 50)}”`,
      }
    }
    if (name === 'match-cutaways') return { doc: bRoll(doc, await helpers.pairings?.(doc)), label: 'Add matching cutaways' }
    if (name === 'copy-look') return { doc: copyLook(doc, args.from as string, args.items as string[], args.what as string), label: `Copy the ${args.what} to ${(args.items as string[]).length} item${(args.items as string[]).length === 1 ? '' : 's'}` }
    if (name === 'match-look') {
      if (!helpers.match) throw Error('Faces cannot be measured here.')
      const named = args.style === undefined ? undefined : findStyle(args.style as string)
      if (!named === (args.shot === undefined)) throw Error('Give a style that exists, or the id of a shot.')
      if (named && !named.match) throw Error(`${named.name} has no approved look. Give a shot that looks right.`)
      const { doc: next, noFace } = await helpers.match(doc, args.items as string[], named ? named.match! : args.shot as string)
      if (next === doc) throw Error('No face was found, so nothing was changed.')
      return { doc: next, label: `Match colors to ${named?.name ?? 'another shot'}`, note: noFace.length ? `No face in ${noFace.join(', ')}; left as it was.` : '' }
    }
    if (name === 'use-color-file') {
      const path = args.file as string | undefined
      if (path && !helpers.colorFile) throw Error('Color files cannot be opened here.')
      const found = path ? await helpers.colorFile!(path) : undefined, strength = args.strength as number | undefined
      const table = found && { ...found, ...(strength !== undefined && strength < 100 ? { amount: strength } : {}), ...(args.first === true ? { first: true as const } : {}) }
      return { doc: withColorFile(doc, args.items as string[], table, args.part === 'background' ? 'roomGrade' : 'grade'), label: table ? `Use the color file ${table.name}` : 'Take the color file away' }
    }
    if (name === 'arrange') return { doc: arrange(doc, args as { layout: string; first: string; second: string; corner?: string }), label: args.layout === 'corner' ? 'Put one picture in the corner' : `Show two pictures ${args.layout === 'stacked' ? 'stacked' : 'side by side'}` }
    if (name === 'center-speaker') {
      if (!helpers.face) throw Error('Faces cannot be looked for here.')
      if ((args.items as string[]).length > 12) throw Error('Looking for faces takes a while: give at most 12 clips at a time.')
      const clips = (args.items as string[]).map(id => { const item = itemOf(doc, id); if (!isClip(item)) throw Error(`${id} is not a video clip.`); return item })
      const { doc: next, found, unsure } = await centerSpeaker(doc, clips, clip => helpers.face!(doc, clip), helpers.stopped)
      if (!found) throw Error('No face is seen clearly enough in those clips, so nothing was moved.')
      return { doc: next, label: `Keep the speaker in frame in ${found} clip${found === 1 ? '' : 's'}`, note: unsure.length ? `No clear face in ${unsure.join(', ')}; left as they were.` : '' }
    }
    if (name === 'match-volume') {
      if (!helpers.loudness) throw Error('Loudness cannot be measured here.')
      const { doc: next, lines } = await matchVolume(doc, media => helpers.loudness!(doc, media))
      return { doc: next, label: 'Even out the volume between recordings', note: lines.join(' ') }
    }
    if (name === 'line-up') {
      const [moved, stays] = [itemOf(doc, args.item as string), itemOf(doc, args.with as string)]
      if (!isClip(moved) || !isClip(stays)) throw Error('Both must be video clips.')
      const heard = await listen(doc, [moved.media, stays.media])
      const [main, other] = [heard.get(stays.media), heard.get(moved.media)]
      const offset = main?.length && other?.length ? soundOffset(main, other) : null
      if (offset === null) throw Error('Their sound does not clearly match, so nothing was moved.')
      return { doc: lineUp(doc, moved, stays, offset, args.sound === true), label: 'Line up two recordings by sound' }
    }
    if (name === 'balance-music') {
      const balance = await balanceOf(doc)
      if (!balance.close.length) throw Error('The music already leaves room for every line.')
      return { doc: balanceMusic(doc, balance), label: 'Lower music under speech', note: `It was too close to the voice in ${balance.close.length} stretches.` }
    }
    if (name === 'switch-camera') return { doc: switchCamera(doc, trackId(doc, args.track)!, range), label: `Show track ${args.track} from ${sec(range.start)} to ${sec(range.end)}` }

    if (name === 'set-marker-state' && args.state === 'approved') throw Error('Only the person approves. Set it to ready when it is done.')
    const action = actionById(name)!
    const { reason: _reason, items, ...rest } = args
    const context = { time, selection }
    if (name === 'delete-range') {
      await listen(doc)
      const all = spokenWords(doc, trackId(doc, args.track))
      const [start, end] = [args.start as number, args.end as number].map(edge => offWord(doc, all, edge))
      const moved = start !== args.start || end !== args.end
      const broken = brokenSongs(await songs(doc), [{ start, end }])
      // A cut inside one word cannot be moved off it without vanishing, so it is made as asked.
      if (moved && end > start) return { doc: runAction(name, { doc, ...context }, { ...rest as Args, start, end }).doc, label: describeCall({ id: name, args: { ...rest as Args, start, end } }), note: `The cut was moved to ${start.toFixed(2)}-${end.toFixed(2)} so that no word is cut in half. ${broken}`.trim() }
      if (broken) return { doc: runAction(name, { doc, ...context }, rest as Args).doc, label: describeCall({ id: name, args: rest as Args }), note: broken }
    }
    if (name === 'set-adjust') for (const id of (items as string[] | undefined) ?? (rest.item === undefined ? [] : [rest.item as string])) {
      const { keys, path } = itemOf(doc, id).props ?? {}, property = rest.property as string
      if (keys?.[property]) throw Error(`${id} has keyframes for “${property}”, which decide it. Change those with set-keyframes.`)
      if (path && (property === 'x' || property === 'y')) throw Error(`${id} moves along a path, which decides its place. Change that with set-path.`)
    }
    if (Array.isArray(items)) {
      if (rest.item !== undefined || rest.scene !== undefined) throw Error('Give either “items” or one item, not both.')
      // All of them or none: a half-done step would be hard to follow and to take back.
      const next = (items as string[]).reduce((from, item) => {
        try { return runAction(name, { doc: from, ...context }, { ...rest as Args, item }).doc } catch (error) { throw Error(`${item}: ${error instanceof Error ? error.message : 'not possible'} None of them were changed.`) }
      }, doc)
      return { doc: next, label: `${describeCall({ id: name, args: rest as Args })} (${items.length} items)` }
    }
    return { doc: runAction(action.id, { doc, ...context }, rest as Args).doc, label: describeCall({ id: name, args: rest as Args }) }
  }

  // --------------------------------------------------------------------- calls

  async function carry(name: string, given: unknown): Promise<Answer> {
    const tool = tools.get(name)
    if (!tool) throw Error(`There is no tool called ${name}.`)
    const args = readArgs(tool.inputSchema, given ?? {}) as Record<string, unknown>
    if (READS.has(name)) {
      const key = name + JSON.stringify(args)
      const doc = now()
      // Asked twice in a row about the same edit, it needs to be told so, not sent it all again.
      if (last.key === key && last.doc === doc) return { text: 'Nothing has changed since you asked this just now; the last answer still holds.' }
      const answer = await read(name, args)
      last = { key, doc }
      return answer
    }
    if (name === 'remember') { helpers.remember(args.note as string, args.where === 'all-videos'); return { text: 'Noted.' } }
    if (name === 'forget') { helpers.forget?.(args.where === 'all-videos'); return { text: 'Forgotten.' } }
    if (planning) throw Error('Nothing may be changed yet. Answer with your plan; the person will say when to start.')
    if (taken) throw Error(TAKEN)
    if (name === 'export-video') {
      if (!helpers.canExport) throw Error('Videos cannot be exported here. The person can use the Export button.')
      if (videos.length) throw Error('Several videos were saved. The person exports them together with “Export all” in the chat.')
      if (!editDuration(now())) throw Error('There is nothing on the timeline to export.')
      exporting = true
      return { text: 'The Save window opens as soon as you finish. The person picks the place there, so say that the export starts after that, not that it is done.' }
    }
    if (name === 'step-back') {
      const undone = steps.at(-1)
      if (!undone) throw Error('You have not changed anything yet.')
      const before = now()
      const after = steps.at(-2)?.doc ?? start!
      if (!helpers.show(after)) { taken = true; throw Error(TAKEN) }
      steps = steps.slice(0, -1)
      return { text: `Took back “${undone.label}”.\n${receipt(before, after)}` }
    }
    if (name === 'save-style') {
      if (!helpers.saveStyle) throw Error('Styles cannot be saved here.')
      return { text: await helpers.saveStyle(now(), args.name as string) }
    }
    if (name === 'save-video') return saveVideo(args.name as string, args.then === 'carry-on')
    const from = now()
    const { doc: changed, label, note } = await edit(name, args)
    const doc = changed === from ? from : settleMotion(from, changed)
    if (helpers.stopped()) throw Error('This request was stopped.')
    if (now() !== from) throw Error('The edit changed while this was being worked out. Read it again and retry.')
    if (doc === from || !validate(from, doc, [])) throw Error('That changed nothing.')
    validate(start ?? from, doc, [...pins])
    if (!helpers.show(doc)) { taken = true; throw Error(TAKEN) }
    start ??= from
    steps = [...steps, { id: `step-${++made}`, label, detail: args.reason as string, doc }]
    const worse = newProblems(from, doc)
    if (name === 'write-post') {
      const problems = checkPost(doc)
      return { text: [`Done: ${label}.`, ...(problems.length ? ['A check of the text found:', ...problems.map(problem => `- ${problem.text}`), 'Fix these with write-post.'] : ['The text passes its check.'])].join('\n') }
    }
    if (name === 'make-thumbnail' && args.remove !== true) {
      const id = args.id as string | undefined ?? doc.thumbs!.at(-1)!.id
      try {
        // Drawn even when it cannot be shown to the assistant, so words that do not fit are still found out.
        const image = await helpers.thumbnail?.(doc, id)
        if (image && helpers.look && looks < stills) { looks++; return { text: `Done: ${id}. This is how it looks. Check that the words can be read at a small size and do not cover a face.`, images: [image] } }
      } catch (error) { return { text: `${id} was kept, but it cannot be drawn: ${error instanceof Error ? error.message : String(error)} Change it.`, error: true } }
      return { text: `Done: ${id}. The person finds it in the window that Export opens.` }
    }
    const waiting = name === 'remove-background' ? await helpers.outline?.(doc) : ''
    return { text: [`Done: ${label}.`, note, waiting, receipt(from, doc), worse].filter(Boolean).join('\n') }
  }

  /** Keeps the draft as a finished video, then starts the next one from the edit as the person left it. */
  async function saveVideo(name: string, carryOn: boolean): Promise<Answer> {
    if (!helpers.save) throw Error('Videos cannot be saved here.')
    if (videos.length >= MAX_VIDEOS) throw Error(`${MAX_VIDEOS} videos is as many as one request may save.`)
    const doc = now()
    if (!editDuration(doc)) throw Error('There is nothing on the timeline to save.')
    if (!carryOn && !steps.length) throw Error('Nothing has been changed since the last one, so this would only be a copy of the edit.')
    if (warned !== doc && checked !== doc) {
      const problems = await fresh(doc)
      checked = doc
      if (problems.length) {
        warned = doc
        return { text: `Not saved yet. A check found:\n${problems.slice(0, 20).map(problem => `- ${problem}`).join('\n')}\nFix what is a real mistake, then save. If it is all meant to be so, save again as it is.`, error: true }
      }
    }
    const { id, name: called } = await helpers.save(doc, name)
    const made: MadeVideo = { id, name: called, length: editDuration(doc), format: doc.format }
    videos = [...videos, made]
    const saved = `Saved “${called}”, ${sec(made.length)}, ${doc.format === 'landscape' ? 'wide' : 'tall'}.`
    if (carryOn) return { text: `${saved} It is a copy; you are still working on the same draft.` }
    if (!helpers.show(start!)) { taken = true; throw Error(`${saved} ${TAKEN}`) }
    steps = []
    // Read afresh for the next one: the person may change the edit in between.
    start = undefined
    return { text: `${saved} The timeline is back to the whole edit, ${sec(editDuration(now()))} long. Read the words again before cutting the next one.` }
  }

  /** Mistakes that were not in the edit when the request began. */
  async function fresh(doc: EditDocument): Promise<string[]> {
    if (!start) return []
    const key = (problem: { kind: string; text: string }) => problem.kind + problem.text.replace(/[\d.]+s/g, '')
    const before = new Set(checkEdit(start, await listen(start), undefined, await songs(start)).map(key))
    return checkEdit(doc, await listen(doc), undefined, await songs(doc)).filter(problem => !isAdvice(problem) && !before.has(key(problem))).map(problem => problem.text)
  }

  let queue: Promise<unknown> = Promise.resolve()
  return {
    tools: [...tools.values()],
    /** Runs one call after those before it. It always answers and never throws. */
    run(name: string, args: unknown): Promise<Answer> {
      const result = queue.then(async (): Promise<Answer> => {
        if (helpers.stopped()) return { text: 'This request was stopped.', error: true }
        if (++calls > most) return { text: 'That is as many steps as one request may take. Stop now, and say what is done and what is left; the person can ask you to go on.', error: true }
        const key = name + JSON.stringify(args)
        try {
          const answer = await carry(name, args)
          failure = { key: '', times: 0 }
          return calls >= most - WARN_BEFORE ? { ...answer, text: `${answer.text}\n(${most - calls} steps left for this request. Finish the most important work first.)` } : answer
        } catch (error) {
          failure = { key, times: failure.key === key ? failure.times + 1 : 1 }
          const why = error instanceof Error ? error.message : typeof error === 'string' ? error : 'That did not work.'
          return { text: `Not done. ${why}${failure.times >= 3 ? ' This has failed the same way three times: do something else.' : ''}`, error: true }
        }
      })
      queue = result
      return result
    },
    /** What the edit still needs, unless the assistant has just been told. */
    async unchecked(): Promise<string[]> {
      const doc = now()
      if (!steps.length || taken || checked === doc) return []
      checked = doc
      return fresh(doc)
    },
    get reading() { return reading },
    get start() { return start },
    get steps() { return steps },
    get videos() { return videos },
    get taken() { return taken },
    /** The draft to export now that the work is done, if that was asked for. */
    get toExport() { return exporting && !taken && !videos.length ? now() : undefined },
  }
}
export type Worker = ReturnType<typeof createWorker>

/** Ids of what can be seen at a moment, the topmost first. */
const showing = (doc: EditDocument, at: number) => [...doc.tracks].reverse().filter(track => !track.hidden)
  .flatMap(track => doc.items.filter(item => item.track === track.id && item.kind !== 'audio' && at >= item.start && at < item.start + item.length)).map(item => `${item.id} ${item.kind}`).join(', ')

/** Mistakes that were not there before a change, so they are noticed at once. */
function newProblems(before: EditDocument, after: EditDocument): string {
  const count = (doc: EditDocument) => {
    const kinds = new Map<string, string[]>()
    for (const problem of checkEdit(doc)) if (!isAdvice(problem)) kinds.set(problem.kind, [...(kinds.get(problem.kind) ?? []), problem.text])
    return kinds
  }
  const old = count(before)
  const worse = [...count(after)].flatMap(([kind, list]) => list.length > (old.get(kind)?.length ?? 0) ? list.slice(-(list.length - (old.get(kind)?.length ?? 0))) : [])
  return worse.length ? `Watch out: ${worse.slice(0, 6).join(' ')}` : ''
}

/** New wording for some words of one line, over the same time. */
function rewrite(doc: EditDocument, all: readonly Spoken[], from: number, to: number, text: string): EditDocument {
  const fresh = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const [first, final] = [sourceOf(doc, all[from]), sourceOf(doc, all[to])]
  const media = first && mediaById(doc, first.media)
  if (!media || !final || final.media !== first!.media || !fresh.length) throw Error('Those words cannot be rewritten together.')
  if (media.language) throw Error('These captions are a translation. Change the original wording first.')
  const middle = (word: { start: number; end: number }) => (word.start + word.end) / 2
  const holds = (cue: { start: number; end: number }, at: number) => at >= cue.start - 0.01 && at <= cue.end + 0.01
  const index = media.transcript.findIndex(cue => cue.words?.some(word => Math.abs(middle(word) - middle(first!)) < 0.02))
  const cue = media.transcript[index]
  if (!cue?.words || !holds(cue, middle(final))) throw Error('Those words are not in one caption line. Correct each line on its own.')
  const a = cue.words.findIndex(word => Math.abs(middle(word) - middle(first!)) < 0.02)
  const b = cue.words.findIndex(word => Math.abs(middle(word) - middle(final)) < 0.02)
  if (a < 0 || b < a) throw Error('Those words cannot be rewritten together.')
  const [start, end] = [cue.words[a].start, cue.words[b].end]
  const step = (end - start) / fresh.length
  const words = [...cue.words.slice(0, a), ...fresh.map((word, at) => ({ text: word, start: start + step * at, end: start + step * (at + 1) })), ...cue.words.slice(b + 1)]
  const fixed = { ...cue, words, text: words.map(word => word.text.trim()).join(' ') }
  return { ...doc, updatedAt: Date.now(), media: doc.media.map(entry => entry === media ? { ...entry, transcript: entry.transcript.map((line, at) => at === index ? fixed : line) } : entry) }
}

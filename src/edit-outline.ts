// The outline of the person in footage, so something else can be shown behind them. It is made in
// the app, once for each file, and kept in parts of 30 pictures. The preview, the export and the
// pictures the assistant looks at all ask here for the outline of a moment, so they always match.

import { invoke, Channel } from '@tauri-apps/api/core'
import { isClip, mediaById, type ClipItem, type EditDocument, type Item, type Media } from './edit-doc.ts'
import type { Behind } from './edit-properties.ts'
import { sourceRange } from './edit-time.ts'

export type Outline = { rate: number; frames: number; width: number; height: number; per: number; parts: readonly number[]; model: string | null }
/** What a file's outline is doing, for the window. */
export type OutlineJob = { state: 'making'; percent: number } | { state: 'failed'; why: string } | { state: 'canceled' }
type Span = [number, number]

/** How many parts stay in memory: about four seconds of two clips. */
const KEPT = 8

const known = new Map<string, Outline>()
const asking = new Map<string, Promise<Outline>>()
const jobs = new Map<string, OutlineJob>()
const parts = new Map<string, Uint8Array>()
const fetching = new Map<string, Promise<Uint8Array>>()
const listeners = new Set<() => void>()
let version = 0
/** Also asks the preview to draw again when something else a picture is made of has become ready. */
export function changed() { version++; for (const tell of listeners) tell() }
/** For `useSyncExternalStore`: the number goes up whenever something about any outline changes. */
export const watchOutlines = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell) } }
export const outlineVersion = () => version

const errorText = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'The outline could not be made.'

/** The picture of a file that is shown at a moment of it. */
export const outlineFrame = (outline: Pick<Outline, 'rate' | 'frames'>, moment: number) =>
  Math.min(outline.frames - 1, Math.max(0, Math.floor(moment * outline.rate + 0.01)))

/** The parts that are needed for some stretches of a file and are not there. */
export function missingParts(outline: Outline, spans: readonly Span[]): number[] {
  const have = new Set(outline.parts)
  const wanted = new Set<number>()
  for (const [from, to] of spans) for (let part = Math.floor(outlineFrame(outline, from) / outline.per); part <= Math.floor(outlineFrame(outline, to) / outline.per); part++) if (!have.has(part)) wanted.add(part)
  return [...wanted].sort((a, b) => a - b)
}

/** The items that show only the person, by the file they are from, with the stretches of it they use. */
export function outlineNeeds(doc: EditDocument): Map<string, { media: Media; spans: Span[] }> {
  const needs = new Map<string, { media: Media; spans: Span[] }>()
  for (const item of doc.items) {
    if ((item.kind !== 'clip' && item.kind !== 'image') || !item.props?.behind) continue
    const media = mediaById(doc, item.media)
    if (!media) continue
    const need = needs.get(media.path) ?? { media, spans: [] }
    need.spans.push(spanOf(item))
    needs.set(media.path, need)
  }
  return needs
}
export function spanOf(item: Item): Span {
  if (!isClip(item)) return [0, 0]
  if (item.props?.freeze) return [item.sourceStart, item.sourceStart]
  const { start, end } = sourceRange(item as ClipItem)
  return [start, Math.max(start, end - 0.001)]
}

/** What is known of a file's outline. The first time it is asked for, or `afresh`, the app is asked. */
export function findOutline(path: string, afresh = false): Promise<Outline> {
  const now = known.get(path)
  if (now && !afresh) return Promise.resolve(now)
  let answer = asking.get(path)
  if (!answer) {
    answer = invoke<Outline>('outline_of', { path }).then(outline => { known.set(path, outline); return outline }).catch(error => {
      // Kept as failed: drawing asks again after every change, and would never stop asking.
      jobs.set(path, { state: 'failed', why: errorText(error) })
      throw error
    }).finally(() => { asking.delete(path); changed() })
    asking.set(path, answer)
  }
  return answer
}
export const outlineOf = (path: string) => known.get(path)
export const outlineJob = (path: string) => jobs.get(path)

let queue: Promise<unknown> = Promise.resolve()
/** Makes what is missing of a file's outline. One file is done at a time. */
export function makeOutline(path: string, spans: readonly Span[], { signal, afresh = false, aside = false, report }: {
  signal?: AbortSignal; afresh?: boolean; report?: (percent: number) => void
  /** Not for the edit itself, so stopping it or failing says nothing about the edit's own outline. */
  aside?: boolean
} = {}): Promise<void> {
  const run = async () => {
    const stop = () => void invoke('outline_cancel').catch(() => {})
    try {
      signal?.throwIfAborted()
      const outline = await findOutline(path)
      if (!afresh && !missingParts(outline, spans).length) return
      jobs.set(path, { state: 'making', percent: 0 })
      changed()
      const progress = new Channel<number>()
      progress.onmessage = percent => {
        if (jobs.get(path)?.state !== 'making') return
        jobs.set(path, { state: 'making', percent })
        report?.(percent)
        changed()
      }
      signal?.addEventListener('abort', stop, { once: true })
      await invoke('outline_make', { path, ranges: spans, afresh, progress })
      if (afresh) for (const key of parts.keys()) if (key.startsWith(`${path}|`)) parts.delete(key)
      last = undefined
      jobs.delete(path)
      await findOutline(path, true)
    } catch (error) {
      const canceled = signal?.aborted || error === 'Canceled.'
      if (aside) jobs.delete(path)
      else jobs.set(path, canceled ? { state: 'canceled' } : { state: 'failed', why: errorText(error) })
      throw canceled ? new DOMException('Canceled', 'AbortError') : Error(errorText(error))
    } finally {
      signal?.removeEventListener('abort', stop)
      changed()
    }
  }
  const mine = queue.then(run, run)
  queue = mine.catch(() => {})
  return mine
}
/** Forgets that a file's outline was stopped or failed, so it is tried again. */
export function retryOutline(path: string) { jobs.delete(path); known.delete(path); changed() }

/** Makes everything an edit still lacks, one file after the other. */
export async function makeMissing(doc: EditDocument, signal?: AbortSignal, report?: (percent: number) => void) {
  const needs = [...outlineNeeds(doc)]
  for (const [at, [path, { spans }]] of needs.entries()) await makeOutline(path, spans, { signal, report: percent => report?.(Math.floor((at * 100 + percent) / needs.length)) })
}

function fetchPart(path: string, part: number): Promise<Uint8Array> {
  const key = `${path}|${part}`
  const here = parts.get(key)
  if (here) { parts.delete(key); parts.set(key, here); return Promise.resolve(here) }
  let answer = fetching.get(key)
  if (!answer) {
    answer = invoke<ArrayBuffer>('outline_part', { path, part }).then(bytes => {
      const pictures = new Uint8Array(bytes)
      parts.set(key, pictures)
      for (const old of parts.keys()) { if (parts.size <= KEPT) break; parts.delete(old) }
      return pictures
    }).finally(() => { fetching.delete(key); changed() })
    fetching.set(key, answer)
  }
  return answer
}

/** How an outline value is shown, once the edge is moved in or out and made harder or softer. */
export function edgeCurve({ edge, soft }: Pick<Behind, 'edge' | 'soft'>): Uint8ClampedArray {
  const middle = 0.5 + edge / 250
  const half = 0.02 + (soft / 100) * 0.96
  return Uint8ClampedArray.from({ length: 256 }, (_, value) => value === 0 ? 0 : value === 255 ? 255 : Math.round(255 * (value / 255 - middle + half) / (2 * half)))
}

let last: { key: string; canvas: HTMLCanvasElement } | undefined
/**
 * The outline of a file at a moment, as a picture that is see-through around the person. `coming`
 * means it is on its way, and nothing means that this part has not been made.
 */
export function outlineAt(path: string, moment: number, behind: Behind): HTMLCanvasElement | 'coming' | undefined {
  const outline = known.get(path)
  if (!outline && jobs.get(path)?.state === 'failed') return undefined
  if (!outline) { void findOutline(path).catch(() => {}); return asking.has(path) ? 'coming' : undefined }
  const frame = outlineFrame(outline, moment)
  const part = Math.floor(frame / outline.per)
  if (!outline.parts.includes(part)) return undefined
  // The next one is fetched while this one plays, so playing never waits for it.
  if (frame % outline.per > outline.per / 2 && outline.parts.includes(part + 1)) void fetchPart(path, part + 1).catch(() => {})
  const pictures = parts.get(`${path}|${part}`)
  if (!pictures) { fetchPart(path, part).catch(() => {
    // It cannot be read, so it counts as missing and is made again.
    const now = known.get(path)
    if (now) { known.set(path, { ...now, parts: now.parts.filter(entry => entry !== part) }); changed() }
  }); return 'coming' }
  const key = `${path}|${frame}|${behind.edge}|${behind.soft}`
  if (last?.key === key) return last.canvas
  const canvas = last?.canvas ?? document.createElement('canvas')
  const { width, height } = outline
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const curve = edgeCurve(behind)
  const image = new ImageData(width, height)
  const from = (frame % outline.per) * width * height
  for (let at = 0; at < width * height; at++) image.data[at * 4 + 3] = curve[pictures[from + at]]
  canvas.getContext('2d')!.putImageData(image, 0, 0)
  last = { key, canvas }
  return canvas
}

/** Waits until the outline of a moment can be drawn. When there is none, the picture is drawn whole. */
export async function readyOutline(path: string, moment: number): Promise<boolean> {
  try {
    const outline = await findOutline(path)
    const part = Math.floor(outlineFrame(outline, moment) / outline.per)
    if (!outline.parts.includes(part)) return false
    await fetchPart(path, part)
    return true
  } catch { return false }
}

/** An answer to the assistant has to come back within about three minutes, and a long clip takes longer. */
const WAIT = 150_000
/** Waits for the outlines of an edit, and says in words when they are not all there afterwards. */
export async function awaitOutlines(doc: EditDocument, stopped: () => boolean, wait = WAIT): Promise<string> {
  const needs = outlineNeeds(doc)
  if (!needs.size) return ''
  for (const [path, { media, spans }] of needs) {
    const outline = await findOutline(path)
    if (missingParts(outline, spans).length && !outline.model) return `The person in ${media.name} cannot be found yet: that needs a model that is not on this computer. The clip shows its background until the person presses “Download it” under Background in the Cutout tab. Tell them.`
  }
  const job = new AbortController()
  const watch = setInterval(() => { if (stopped()) job.abort() }, 300)
  let far = 0
  const work = makeMissing(doc, job.signal, percent => { far = percent }).finally(() => clearInterval(watch))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>(done => { timer = setTimeout(() => done('late'), wait) })
  work.catch(() => {})
  const answer = await Promise.race([work, late]).finally(() => clearTimeout(timer))
  return answer === 'late' ? `The person is still being outlined, ${far}% done. Go on with other work; look-at waits for the rest.` : ''
}

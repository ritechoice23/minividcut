import {
  editDuration,
  mediaById,
  isClip,
  isVisual,
  sourceToTimeline,
  timelineToSource,
  topVisualAt,
  trackWords,
  type EditDocument as Doc,
  type Item,
} from './edit-doc.ts'
import { provideStyles, readRecipe, recipes, styleDraft, styleGroups, type Recipe, type Group } from './edit-styles.ts'
import { commitStep, emptyHistory } from './edit-history.ts'
import { alignCuts, detectBeats } from './edit-analysis.ts'
import { captionProps } from './edit-caption-look.ts'

export const presetKey = 'minividcut.reference-styles.v1'
export function presets() {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(presetKey) ?? '[]')
    if (!Array.isArray(list)) return []
    return list
      .flatMap((r): Recipe[] => { const recipe = readRecipe(r); return recipe ? [recipe] : [] })
      .slice(0, 30)
  } catch {
    return []
  }
}
provideStyles(presets)

export const MAX_PRESETS = 30
/** Keeps the person's own styles on this device. False when the device refuses. */
export function keepPresets(list: readonly Recipe[]): boolean {
  try { localStorage.setItem(presetKey, JSON.stringify(list.slice(0, MAX_PRESETS))); return true } catch { return false }
}

export const scenes = (d: Doc) => d.items.filter(isVisual).sort((a, b) => a.start - b.start)
export const sceneName = (d: Doc, i: Item) =>
  i.kind === 'text'
    ? i.text
    : i.kind === 'shape' || i.kind === 'layer'
      ? i.kind === 'shape' ? i.shape : i.effect
    : mediaById(d, i.media)
        ?.name.replace(/\.[^.]+$/, '')
        .replace(/[_-]/g, ' ') || 'Scene'
export const protections = ['Titles', 'Mix', 'Color', 'Captions'] as const
export type Pin = (typeof protections)[number] | `scene:${string}`
export type Request = {
  first?: string
  last?: string
  titleAt?: string
  rhythm?: number
  timing?: Map<string, number>
  beats?: number[]
  recipe?: Recipe
  target?: number
  scope?: string
  count?: number
  pace?: number
  hold?: number
  quieter?: boolean
  rhythmOnly?: boolean
  pins: Pin[]
}
export type Frame = { draft: Doc; label: string; at: number; until: number }
export function validate(base: Doc, draft: Doc, pins: Pin[]) {
  const step = commitStep(emptyHistory(), base, draft)
  if (step && 'refused' in step)
    throw Error(
      step.refused === 'locked' ? 'Unlock the affected track first.' : 'Invalid revision. Check the timeline for overlaps.',
    )
  if (base.media !== draft.media) {
    for (const item of base.items) {
      if (
        item.kind !== 'clip' ||
        (!pins.includes('Captions') &&
          !pins.includes(`scene:${item.id}`) &&
          !base.tracks.find((t) => t.id === item.track)?.locked)
      )
        continue
      if (JSON.stringify(mediaById(base, item.media)) !== JSON.stringify(mediaById(draft, item.media)))
        throw Error('Caption source is locked. Unlock it before editing words.')
    }
  }
  for (const pin of pins) {
    const part = (d: Doc) =>
      d.items.flatMap((i): unknown[] => {
        if ((pin === 'Titles' && i.kind === 'text') || (pin === 'Mix' && i.kind === 'audio') || pin === 'scene:' + i.id)
          return [i]
        if (isVisual(i) && pin === 'Color') return [[i.id, i.props?.filter, i.props?.intensity]]
        if (i.kind === 'clip' && pin === 'Captions') return [[i.id, captionProps(i.props)]]
        return []
      })
    if (JSON.stringify(part(base)) !== JSON.stringify(part(draft)))
      throw Error('This change affects a lock. Remove the lock or narrow the request.')
  }
  return !!step
}

export function scopeFor(d: Doc, text: string, time: number, selected?: string) {
  const shots = scenes(d)
  const num = text.match(/\b(?:shot|scene|clip)\s*#?(\d+)\b/i)
  const here = /\b(?:this|current) (?:scene|shot|clip)\b/i.test(text)
  if (num || here) {
    const match = num ? shots[Number(num[1]) - 1] : (shots.find((i) => i.id === selected) ?? topVisualAt(d, time))
    if (!match) throw Error('No matching shot. Choose a scene below the preview.')
    return match.id
  }
  if (/\b(?:entire|whole) (?:video|edit|timeline)\b/i.test(text)) return
  const match = shots.filter((i) => {
    const name = sceneName(d, i).toLowerCase()
    return name.length >= 3 && text.toLowerCase().includes(name)
  })
  if (match.length > 1 && !match.some((i) => i.id === selected))
    throw Error('Several shots match. Select one or use its scene number.')
  return match.find((i) => i.id === selected)?.id ?? match[0]?.id ?? selected
}

export function parseRequest(
  text: string,
  d: Doc,
  time: number,
  selected: string | undefined,
  pins: Pin[],
  versions: Recipe[],
) {
  const lower = text.toLowerCase().replace(/\bmusic video\b/g, 'beat sync')
  const named = (phrase?: string) => {
    if (!phrase) return
    const match = scopeFor(d, phrase, time)
    if (!match) throw Error('No matching filename for “' + phrase.trim() + '”. Use a scene number.')
    return match
  }
  const first = named(lower.match(/\b(?:open with|start (?:on|with)) (.*?)(?:,|\.| and |$)/)?.[1])
  const last = named(lower.match(/\bend (?:at|on|with) (.*?)(?:,|\.|$)/)?.[1])
  const titleAt = named(lower.match(/\bsave (.*?) for the title/)?.[1])
  const matches = recipes
    .filter((r) => lower.includes(r.name.toLowerCase()))
    .sort((a, b) => lower.indexOf(a.name.toLowerCase()) - lower.indexOf(b.name.toLowerCase()))
  const many =
    /\b(?:variations?|versions?|alternatives?|different cuts|(?:three|3) (?:\d+(?:\.\d+)?[ -]?(?:seconds?|s) )?cuts|3 more)\b/i.test(
      text,
    )
  const hold = lower
    .replace(/\b(one|two|three|four|five)\b/g, (s) => String(['', 'one', 'two', 'three', 'four', 'five'].indexOf(s)))
    .match(/\b(?:hold|extend)\b.*?(\d+(?:\.\d+)?)\s*(?:more )?(?:s\b|seconds?)/i)
  const quieter = /\b(lower|quieter|reduce|softer|turn down)\b/i.test(text) && /music|soundtrack/i.test(text)
  const rhythm = text.match(/\b([abc])(?:['’]s)?\s+(?:faster |slower )?(?:rhythm|pacing|pace|timing)/i)
  const from = text.match(/\b(?:keep|use|take)\s+([abc])(?:['’]s|\b(?=\s*$))/i)
  const faster = /\b(faster|quicker|speed up)\b/i.test(text)
  if (!first && !last && !titleAt && !matches.length && !many && !hold && !quieter && !rhythm && !from && !faster) return
  const letter = (s: string) => s.toUpperCase().charCodeAt(0) - 65
  const index = from && (!rhythm || from.index! + from[0].length <= rhythm.index!) ? letter(from[1]) : undefined
  if ((index !== undefined && !versions[index]) || (rhythm && !versions[letter(rhythm[1])]))
    throw Error('Create three variations first.')
  const keep = new Set(pins)
  const protectedText = lower.match(/\bkeep\b([^.!?]*)/)?.[1] ?? ''
  if (protectedText.includes('title')) keep.add('Titles')
  if (protectedText.includes('music')) keep.add('Mix')
  const scope = first || last || titleAt ? undefined : scopeFor(d, text, time, selected)
  if (hold && !scope) throw Error('Choose a scene to extend.')
  const next = lower.match(/next (one|two|three|\d+) (?:shots?|scenes?|clips?)/)
  if (next && !scope) throw Error('Choose the first shot in Scenes.')
  const count = next ? 1 + ({ one: 1, two: 2, three: 3 }[next[1]] ?? Number(next[1])) : 1
  const duration = !hold && text.match(/(\d+(?:\.\d+)?)[ -]*(?:s\b|seconds?)/i)
  const target = duration ? Number(duration[1]) : undefined
  if (target !== undefined && (target < 0.5 || target > 86400))
    throw Error('Choose a duration between half a second and one day.')
  const choices = many ? [...new Set([...matches, ...recipes])].slice(0, 3) : matches.slice(0, 1)
  const options: Request = {
    first,
    last,
    titleAt,
    scope,
    count,
    pins: [...keep],
    target,
    hold: hold ? Number(hold[1]) : undefined,
    quieter,
    rhythm: rhythm ? letter(rhythm[1]) : undefined,
    pace: rhythm ? versions[letter(rhythm[1])].shot : faster ? 0 : undefined,
    rhythmOnly: !!rhythm || faster,
  }
  return { options, choices, index }
}

/**
 * Where a playhead moment in `a` sits in `b`, by source time — never by shot proportion.
 * A shot shortened from 10s to 5s keeps the same source moment under the playhead
 * (clamped to the piece's end when that moment was cut away), so transfers between
 * versions, modes and previews do not shift what is being watched.
 */
/** The moment, in `after`, that a change is about. Items that only moved along with it do not count. */
export function whereChanged(before: Doc, after: Doc): number {
  const old = new Map(before.items.map((item) => [item.id, item]))
  const plain = (item: Item) => JSON.stringify({ ...item, start: 0 })
  const touched = after.items
    .filter((item) => !old.has(item.id) || plain(old.get(item.id)!) !== plain(item))
    // A clip that lost its end changed there, not at its beginning.
    .map((item) => {
      const was = old.get(item.id)
      const cutShort = was && item.length < was.length && plain({ ...was, length: 0 }) === plain({ ...item, length: 0 })
      return cutShort ? Math.max(item.start, item.start + item.length - 0.6) : item.start
    })
  if (touched.length) return Math.min(...touched)
  const left = new Set(after.items.map((item) => item.id))
  const moved = after.items.filter((item) => old.get(item.id)?.start !== item.start).map((item) => item.start)
  const gone = before.items.filter((item) => !left.has(item.id)).map((item) => item.start)
  return Math.min(...(gone.length ? gone : moved.length ? moved : [0]), editDuration(after))
}
export function matchedTime(a: Doc, b: Doc, time: number) {
  const fallback = Math.min(Math.max(0, time), editDuration(b))
  const shot = topVisualAt(a, time)
  if (!shot) return fallback
  const dest = b.items.find((i) => i.id === shot.id)
  if (shot.kind === 'clip') {
    const source = timelineToSource(shot, time)
    // The same occurrence, wherever it moved or was trimmed to.
    if (dest && isClip(dest)) {
      const rate = dest.props?.rate ?? 1
      // A held picture is the same moment all the way, so the place within it is kept.
      if (shot.props?.freeze || dest.props?.freeze) return dest.start + ((time - shot.start) * dest.length) / shot.length
      if (dest.props?.reverse) return dest.start + Math.min(dest.length, Math.max(0, dest.length - (source - dest.sourceStart) / rate))
      const destEnd = dest.sourceStart + dest.length * rate
      if (source >= dest.sourceStart && source < destEnd) return dest.start + (source - dest.sourceStart) / rate
      if (source >= destEnd) return dest.start + dest.length
      return dest.start
    }
    // The occurrence is gone; the same source moment elsewhere (a repeat) still matches.
    const spot = sourceToTimeline(b, shot.media, { start: source, end: source + 0.02 })[0]
    return spot ? spot.start : fallback
  }
  // Pictures have no source time, so relative position inside the picture is preserved.
  if (dest && isVisual(dest)) return dest.start + ((time - shot.start) * dest.length) / shot.length
  return fallback
}

const seconds = (n: number) => Number(n.toFixed(2)) + 's'
// Allocate a duration by style weights, redistributing spare time when a source is too short.
function shotBudget(shots: ReturnType<typeof scenes>, target: number, recipe: Recipe) {
  const weights = shots.map(
    (_, n) => 1 + (n % 2 === 0 && n + 1 < shots.length ? 1 : n % 2 ? -1 : 0) * Math.min(0.4, 1 / recipe.shot),
  )
  const times = shots.map((i) => Math.min(0.2, i.length))
  let remaining = target - times.reduce((a, b) => a + b, 0)
  let weight = weights.reduce((a, b) => a + b, 0)
  const order = shots
    .map((shot, i) => ({ i, capacity: (shot.length - times[i]) / weights[i] }))
    .sort((a, b) => a.capacity - b.capacity)
  for (const { i, capacity } of order) {
    if (remaining <= 0) break
    const amount = Math.min(capacity, remaining / weight) * weights[i]
    times[i] += amount
    remaining -= amount
    weight -= weights[i]
  }
  return times
}

export function* changes(base: Doc, q: Request): Generator<Frame> {
  let draft = base
  if (q.first || q.last) {
    const main = scenes(base)
    const lane = main.filter((i) => i.track === main[0]?.track)
    if (!lane.length || [q.first, q.last].some((id) => id && !lane.some((i) => i.id === id)) || q.first === q.last)
      throw Error('Choose opening and closing shots from the same sequence.')
    if (lane.some((i, n) => i.link || (n && Math.abs(i.start - lane[n - 1].start - lane[n - 1].length) > 0.001)))
      throw Error('Close gaps and unlink these shots before reordering.')
    const rank = (id: string) => (id === q.first ? -1 : id === q.last ? 1 : 0)
    const ordered = [...lane].sort((a, b) => rank(a.id) - rank(b.id))
    let at = lane[0].start
    const items = new Map(
      ordered.map((i) => {
        const moved = { ...i, start: at }
        if (i === ordered[0]) delete moved.transition
        at += i.length
        return [i.id, moved]
      }),
    )
    const next = { ...base, items: base.items.map((i) => items.get(i.id) ?? i) }
    if (validate(base, next, q.pins)) {
      draft = next
      yield { draft, label: 'Reordered scenes', at: lane[0].start, until: at }
    }
  }
  const sequence = draft
  const all = scenes(sequence)
  const start = q.scope ? all.findIndex((i) => i.id === q.scope) : 0
  if (start < 0 || !all.length) throw Error('Add footage or select an available scene.')
  const lane = all.filter((i) => i.track === all[start].track)
  const offset = lane.indexOf(all[start])
  const shots = q.scope ? lane.slice(offset, offset + (q.count ?? 1)) : lane
  if (q.scope && shots.length !== (q.count ?? 1)) throw Error('There are fewer shots left than requested.')
  const ids = new Set(shots.map((i) => i.id))
  const { recipe, pins } = q
  const music = (i: Item) => i.kind === 'audio' && !mediaById(base, i.media)?.transcript.length
  if (q.quieter && !base.items.some(music)) throw Error('Add music on an audio track first.')
  const speech = sequence.tracks.flatMap((t) => trackWords(sequence, t.id))
  if (recipe || q.hold !== undefined || q.rhythmOnly) {
    const budget = recipe && q.target ? shotBudget(shots, q.target, recipe) : undefined
    for (const [n, source] of shots.entries()) {
      const shot = draft.items.find((i) => i.id === source.id)!
      if (!isVisual(shot)) continue
      const pace = q.pace === 0 ? shot.length * 0.8 : (q.pace ?? budget?.[n] ?? recipe?.shot ?? shot.length)
      const length =
        q.timing?.get(shot.id) ??
        Math.round((q.hold !== undefined ? shot.length + q.hold : Math.min(shot.length, Math.max(0.2, pace))) * 1000) / 1000
      const end = shot.start + shot.length
      const delta = length - shot.length
      if (Math.abs(delta) < 0.04) continue
      if (
        !Number.isFinite(length) ||
        length > 86400 ||
        (shot.kind === 'clip' &&
          shot.sourceStart + length * (shot.props?.rate ?? 1) > (mediaById(base, shot.media)?.duration ?? 0) + 0.001)
      )
        throw Error('There is not enough source footage to hold that shot longer.')
      if (delta < 0 && speech.some((w) => w.start < source.start + source.length && w.end > source.start + length)) continue
      if (shot.link || draft.items.some((i) => i.track === shot.track && i.start >= end && i.link))
        throw Error('Unlink the affected clips before changing timing.')
      const next = {
        ...draft,
        items: draft.items.map((i) =>
          i.id === shot.id
            ? {
                ...shot,
                length,
                ...(shot.transition
                  ? { transition: { ...shot.transition, length: Math.min(shot.transition.length, length / 2) } }
                  : {}),
              }
            : isVisual(i) && i.track === shot.track && i.start >= end - 0.00001
              ? { ...i, start: Math.round((i.start + delta) * 1000) / 1000 }
              : i,
        ),
      }
      if (validate(draft, next, pins)) {
        draft = next
        yield {
          draft,
          label: sceneName(base, shot) + ' · ' + seconds(shot.length) + ' → ' + seconds(length),
          at: shot.start,
          until: shot.start + length,
        }
      }
    }
  }
  if (!q.scope && !pins.includes('Titles') && draft !== sequence) {
    const endOfPicture = (d: Doc) => Math.max(...scenes(d).map((i) => i.start + i.length))
    const oldEnd = endOfPicture(sequence)
    const end = endOfPicture(draft)
    // Keep end titles attached to the last frame. Leave intentional post-roll alone.
    if (end < oldEnd) {
      const next = {
        ...draft,
        items: draft.items.map((i) => {
          if (i.kind !== 'text' || i.props?.sticker || i.start + i.length <= end || i.start + i.length > oldEnd + 0.001)
            return i
          const length = Math.min(i.length, end)
          return { ...i, start: end - length, length }
        }),
      }
      if (validate(draft, next, pins)) {
        draft = next
        yield { draft, label: 'Fit titles to the cut', at: Math.max(0, end - 1), until: end }
      }
    }
  }
  if (recipe && !q.rhythmOnly) {
    const groups = styleGroups(draft, recipe).filter(
      (g: Group) =>
        g !== 'Pacing' && !pins.includes(g as Pin) && (!q.scope || ['Color', 'Transitions', 'Captions'].includes(g)),
    )
    for (const g of groups) {
      const next = styleDraft(draft, recipe, [g], undefined, q.scope ? ids : undefined)
      if (!validate(draft, next, pins)) continue
      draft = next
      const first = draft.items.find((i) => i.id === shots[0].id)!
      yield {
        draft,
        label: recipe.name + ' · ' + g,
        at: first.start,
        until: q.scope ? first.start + first.length : editDuration(draft),
      }
    }
  }
  if (recipe && !q.scope && q.beats?.length && recipe.beats) {
    const next = alignCuts(draft, q.beats)
    if (validate(draft, next, pins)) {
      draft = next
      yield { draft, label: 'Aligned nearby cuts to music', at: 0, until: editDuration(draft) }
    }
  }
  if (q.titleAt) {
    const scene = draft.items.find((i) => i.id === q.titleAt)
    const title = draft.items.find((i) => i.kind === 'text' && !i.props?.sticker)
    if (!scene || !title) throw Error('Add a title and choose its scene first.')
    const next = {
      ...draft,
      items: draft.items.map((i) =>
        i === title
          ? { ...i, start: scene.start, length: Math.min(i.length, scene.length), props: { ...i.props, animation: 'Fade' } }
          : i,
      ),
    }
    if (validate(draft, next, pins)) {
      draft = next
      yield {
        draft,
        label: 'Fade title over ' + sceneName(draft, scene),
        at: scene.start,
        until: scene.start + scene.length,
      }
    }
  }
  if (q.quieter || ((recipe || q.rhythmOnly) && !q.scope && !pins.includes('Mix'))) {
    const finish = Math.max(0, ...draft.items.filter((i) => !music(i)).map((i) => i.start + i.length))
    const next = {
      ...draft,
      items: draft.items.map((i) =>
        !music(i)
          ? i
          : q.quieter
            ? { ...i, props: { ...i.props, gain: Math.max(-60, (i.props?.gain ?? 0) - 6) } }
            : finish - i.start >= 0.04
              ? { ...i, length: Math.min(i.length, finish - i.start) }
              : i,
      ),
    }
    if (validate(draft, next, pins))
      yield { draft: next, label: q.quieter ? 'Music · −6 dB' : 'Fit music to cut', at: 0, until: finish }
  }
}

export function musicBeats(doc: Doc, peaks: Record<string, number[]>) {
  const item = doc.items.find((i) => i.kind === 'audio' && !mediaById(doc, i.media)?.transcript.length)
  if (item?.kind !== 'audio') return []
  const source = mediaById(doc, item.media)
  if (!source) return []
  const rate = item.props?.rate ?? 1
  return detectBeats(peaks[doc.id + ':' + source.path] ?? [], source.duration)
    .map((t) => item.start + (t - item.sourceStart) / rate)
    .filter((t) => t >= item.start && t < item.start + item.length)
}

/**
 * Where an edit goes. One rule for every gesture (timeline, inspector, library, canvas,
 * assistant): with no preview it is a normal undoable commit; during a preview it amends
 * the draft; a streaming preview is settled first so nothing is lost silently.
 */
export type EditRoute = 'commit' | 'amend' | 'settle' | 'review' | 'original'
export function routeEdit(state: { review: boolean; run?: { stream?: unknown; before?: boolean } | null }): EditRoute {
  if (state.review) return 'review'
  const run = state.run
  if (!run) return 'commit'
  if (run.before) return 'original'
  if (run.stream) return 'settle'
  return 'amend'
}

/** Plain-language differences for one item between two documents, for the before/after readout. */
export function describeChange(base: Doc, draft: Doc, id: string): string[] {
  const a = base.items.find((i) => i.id === id)
  const b = draft.items.find((i) => i.id === id)
  if (!a && !b) return []
  if (!a) return ['Added by the preview.']
  if (!b) return ['Removed by the preview.']
  const s = (n: number) => n.toFixed(2) + ' s'
  const out: string[] = []
  if (Math.abs(a.start - b.start) > 0.0005) out.push(`Starts at ${s(a.start)} → ${s(b.start)}`)
  if (Math.abs(a.length - b.length) > 0.0005) out.push(`Length ${s(a.length)} → ${s(b.length)}`)
  if (a.track !== b.track) out.push('Moved to another track')
  if ('sourceStart' in a && 'sourceStart' in b && Math.abs(a.sourceStart - b.sourceStart) > 0.0005)
    out.push(`Source from ${s(a.sourceStart)} → ${s(b.sourceStart)}`)
  const list = (i: typeof a) => ('effects' in i && i.effects ? i.effects.map((e) => String(e)).sort().join(', ') : '')
  if (list(a) !== list(b)) out.push(`Effects: ${list(a) || 'none'} → ${list(b) || 'none'}`)
  const t = (i: typeof a) => ('transition' in i && i.transition ? i.transition.kind : 'none')
  if (t(a) !== t(b)) out.push(`Transition: ${t(a)} → ${t(b)}`)
  if (a.kind === 'text' && b.kind === 'text' && a.text !== b.text) out.push(`Text “${a.text}” → “${b.text}”`)
  if (JSON.stringify(a.props ?? {}) !== JSON.stringify(b.props ?? {})) out.push('Look or sound adjusted')
  return out.length ? out : ['Unchanged.']
}

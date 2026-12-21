import {
  deleteItem,
  isVisual,
  moveItem,
  splitAt,
  topVisualAt,
  type EditDocument as Doc,
} from './edit-doc.ts'
import { duplicateItems, trimAt } from './edit-precision.ts'
import { setProps } from './edit-render.ts'
import { scenes } from './edit-director.ts'

/**
 * Local, assistant-free requests about one shot or track. Every operation is a plain
 * document change; the caller shows it as a preview, so it is validated, locked-aware
 * and undoable like any other edit. Returns null when the text is not one of these
 * requests, and throws a message that names the fix when it is but cannot be done.
 */
export type ShotOp = { draft: Doc; label: string }

const ref = String.raw`(?:(?:the )?(?:shot|scene|clip) #?(\d+)|(this|current) (?:shot|scene|clip)|it)`
const number = String.raw`(\d+(?:\.\d+)?)`

export const SHOT_COMMANDS = [
  'delete scene 2',
  'duplicate scene 3',
  'split this shot at 12 seconds',
  'trim the end of scene 1 by 2 seconds',
  'slow down scene 2 / speed up scene 4 to 1.5x',
  'move scene 3 to the start / before scene 1 / to track 2',
  'mute track 2',
]

export function shotCommand(d: Doc, text: string, time: number, selected?: string): ShotOp | null {
  const command = text
    .toLowerCase()
    .trim()
    .replace(/^(?:please|can you|could you)\s+/, '')
    .replace(/[.!?]+$/, '')
  const shots = scenes(d)
  const pick = (match: RegExpMatchArray | null, at: number) => {
    if (!match) return undefined
    const num = match[at]
    if (num) {
      const shot = shots[Number(num) - 1]
      if (!shot) throw Error(`There is no scene ${num}. This edit has ${shots.length}.`)
      return shot
    }
    const here = shots.find((i) => i.id === selected) ?? topVisualAt(d, time)
    if (!here) throw Error('Select a shot on the timeline first, or say its scene number.')
    return here
  }

  let m = command.match(new RegExp(`^(?:delete|remove|drop) ${ref}$`))
  if (m) {
    const shot = pick(m, 1)!
    const draft = deleteItem(d, shot.id)
    return { draft, label: 'Delete scene ' + (shots.indexOf(shot) + 1) }
  }

  m = command.match(new RegExp(`^duplicate ${ref}$`))
  if (m) {
    const shot = pick(m, 1)!
    const draft = duplicateItems(d, [shot.id])
    if (draft === d) throw Error('There is no room after that shot. Make space or unlock its track first.')
    return { draft, label: 'Duplicate scene ' + (shots.indexOf(shot) + 1) }
  }

  m = command.match(new RegExp(`^split (?:${ref} )?(?:at|after) (?:${number} ?(?:s|sec|secs|seconds?)|the playhead|here|now)$`))
  if (m) {
    const shot = m[1] || m[2] ? pick(m, 1)! : (shots.find((i) => i.id === selected) ?? topVisualAt(d, time))
    if (!shot) throw Error('Select a shot on the timeline first, or say its scene number.')
    const at = m[3] !== undefined ? Number(m[3]) : time
    const draft = splitAt(d, shot.id, at)
    if (draft === d) throw Error(`Scene ${shots.indexOf(shot) + 1} does not cross ${at.toFixed(1)} s. Choose a time inside it.`)
    return { draft, label: 'Split scene ' + (shots.indexOf(shot) + 1) }
  }

  m = command.match(new RegExp(`^trim (?:the )?(start|beginning|end) of ${ref} by ${number} ?(?:s|sec|secs|seconds?)$`))
  if (m) {
    const shot = pick(m, 2)!
    const by = Number(m[4])
    if (!(by > 0) || by >= shot.length) throw Error(`Trim less than the shot's ${shot.length.toFixed(1)} s.`)
    const edge = m[1] === 'end' ? 'out' : 'in'
    const draft = trimAt(d, shot.id, edge === 'in' ? shot.start + by : shot.start + shot.length - by, edge)
    if (draft === d) throw Error('That trim was not possible. Unlock the track or choose a smaller amount.')
    return { draft, label: `Trim ${m[1]} of scene ${shots.indexOf(shot) + 1}` }
  }

  m = command.match(new RegExp(`^(slow down|speed up|set speed of) ${ref}(?: to ${number} ?x)?$`))
  if (m) {
    const shot = pick(m, 2)!
    const wanted = m[4] !== undefined ? Number(m[4]) : m[1] === 'slow down' ? 0.5 : 2
    if (wanted < 0.5 || wanted > 2) throw Error('Speed can be set from 0.5x to 2x.')
    if (!('media' in shot) || !isVisual(shot)) throw Error('Only footage and pictures can change speed.')
    const draft = setProps(d, shot.id, { rate: wanted })
    if (draft === d) throw Error('That speed would make the shot too short.')
    return { draft, label: `Scene ${shots.indexOf(shot) + 1} at ${wanted}x` }
  }

  // Re-lays a track's pictures end to end in a new order, from where the first one began.
  const relay = (shot: (typeof shots)[number], place: (others: typeof shots) => typeof shots) => {
    const lane = d.items.filter(isVisual).filter((i) => i.track === shot.track).sort((a, b) => a.start - b.start)
    const order = place(lane.filter((i) => i.id !== shot.id))
    let cursor = lane[0].start
    const starts = new Map<string, number>()
    for (const item of order) {
      starts.set(item.id, Math.round(cursor * 1000) / 1000)
      cursor += item.length
    }
    return { ...d, updatedAt: Date.now(), items: d.items.map((i) => (starts.has(i.id) ? { ...i, start: starts.get(i.id)! } : i)) }
  }

  m = command.match(new RegExp(`^move ${ref} to the (start|beginning|end)$`))
  if (m) {
    const shot = pick(m, 1)!
    const atEnd = m[3] === 'end'
    const draft = relay(shot, (others) => (atEnd ? [...others, shot] : [shot, ...others]))
    return { draft, label: `Move scene ${shots.indexOf(shot) + 1} to the ${atEnd ? 'end' : 'start'}` }
  }

  m = command.match(new RegExp(`^move ${ref} (before|after) (?:the )?(?:shot|scene|clip) #?(\\d+)$`))
  if (m) {
    const shot = pick(m, 1)!
    const other = shots[Number(m[4]) - 1]
    if (!other) throw Error(`There is no scene ${m[4]}. This edit has ${shots.length}.`)
    if (other.id === shot.id) throw Error('Choose a different scene to move it next to.')
    if (other.track !== shot.track) throw Error('Those scenes are on different tracks. Move one to the other track first.')
    const draft = relay(shot, (others) => {
      const at = others.findIndex((i) => i.id === other.id)
      return [...others.slice(0, m![3] === 'before' ? at : at + 1), shot, ...others.slice(m![3] === 'before' ? at : at + 1)]
    })
    return { draft, label: `Move scene ${shots.indexOf(shot) + 1} ${m[3]} scene ${m[4]}` }
  }

  m = command.match(new RegExp(`^move ${ref} to track (\\d+)$`))
  if (m) {
    const shot = pick(m, 1)!
    const track = d.tracks[Number(m[3]) - 1]
    if (!track) throw Error(`There is no track ${m[3]}. This edit has ${d.tracks.length}.`)
    if (track.id === shot.track) throw Error(`Scene ${shots.indexOf(shot) + 1} is already on ${track.name}.`)
    const draft = moveItem(d, shot.id, { start: shot.start, track: track.id })
    if (draft === d) throw Error(`There is no room on ${track.name} at ${shot.start.toFixed(1)} s. Free that spot first.`)
    return { draft, label: `Move scene ${shots.indexOf(shot) + 1} to ${track.name}` }
  }

  m = command.match(/^(mute|unmute|hide|show|lock|unlock) track (\d+)$/)
  if (m) {
    const track = d.tracks[Number(m[2]) - 1]
    if (!track) throw Error(`There is no track ${m[2]}. This edit has ${d.tracks.length}.`)
    const key = m[1].endsWith('mute') ? 'muted' : m[1] === 'hide' || m[1] === 'show' ? 'hidden' : 'locked'
    const on = m[1] === 'mute' || m[1] === 'hide' || m[1] === 'lock'
    if (!!track[key] === on) throw Error(`${track.name} is already ${on ? '' : 'not '}${key}.`)
    const draft = { ...d, updatedAt: Date.now(), tracks: d.tracks.map((t) => (t === track ? { ...t, [key]: on } : t)) }
    return { draft, label: `${m[1][0].toUpperCase()}${m[1].slice(1)} ${track.name}` }
  }
  return null
}

/** Used for an unrecognised request: the things that work without an assistant, so nothing fails silently. */
export const capabilityHint =
  'I can do these on the timeline without an assistant: delete, duplicate, split, trim, slow down or speed up a scene (“trim the end of scene 2 by 1 second”), move a scene to the start or end, and mute, hide or lock a track. Styles, cuts and the quick tools work too.'


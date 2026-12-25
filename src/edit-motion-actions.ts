// The editor's actions for movement: keyframes, moves, paths, following and groups. They are part of the one
// list in edit-actions.ts, which passes in how arguments are read.

import type { ActionContext, ActionDef, Args, Param } from './edit-actions.ts'
import { findItem, type EditDocument, type Item } from './edit-doc.ts'
import { CURVE_PRESETS, PACES, parseCurve, type Curve } from './edit-ease.ts'
import { baseValue, channelAt, channelOf, channelsFor, CHANNELS, dropKeys, fits, PLACE, putKey, SAME_KEY, type Key, type Keys } from './edit-keys.ts'
import { arrivalOf, bakeMove, cascade, followPatch, movePatch, ownMoves, releasePatch, useMove } from './edit-motion.ts'
import { LOOPS, PARTS, PASSES, SIDES, type Phase } from './edit-moves.ts'
import { newPath, parsePath } from './edit-path.ts'
import { position, type Props } from './edit-properties.ts'
import { setProps } from './edit-render.ts'
import { linkItems, selectionIds } from './edit-precision.ts'

type Reading = {
  itemParams: readonly Param[]
  at: (hint?: string) => Param
  choose: (name: string, hint: string, choices: readonly string[], optional?: boolean) => Param
  num: (args: Args, name: string, fallback?: number) => number
  str: (args: Args, name: string, fallback?: string) => string
  flag: (args: Args, name: string, fallback: boolean) => boolean
  oneOf: <T extends string>(args: Args, name: string, choices: readonly T[], fallback?: T) => T
  has: (args: Args, name: string) => boolean
  targetItem: (ctx: ActionContext, args: Args) => Item
}
const WHEN = { arrive: 'in', leave: 'out', loop: 'loop' } as const satisfies Record<string, Phase>
export const WHENS = Object.keys(WHEN) as (keyof typeof WHEN)[]
const MOVE_NAMES = [...new Set([...Object.keys(PASSES), ...Object.keys(LOOPS), 'None'])]
const round = (value: number) => Math.round(value * 1000) / 1000
const fail = (message: string): never => { throw Error(message) }

/** Reads "1.2, 1.7 2.2" as numbers. */
const numbers = (text: string): number[] => text.split(/[\s,;]+/).filter(Boolean).map(part => { const value = Number(part); return Number.isFinite(value) ? value : fail(`“${part}” is not a number.`) })

/** Replaces the keyframes of one property, from times on the timeline. */
export function setKeyframes(doc: EditDocument, item: Item, name: string, list: readonly { at: number; value: number | string; ease?: string }[]): EditDocument {
  if (!channelsFor(item).includes(name)) fail(`${item.id} cannot change “${name}” over time. It can change ${channelsFor(item).join(', ') || 'nothing'}.`)
  const { min, max } = channelOf(name)!
  const keys: Key[] = list.map(({ at, value, ease }) => {
    const v = min === undefined ? String(value).toLowerCase() : Number(value)
    if (!fits(name, v)) fail(min === undefined ? `“${value}” is not a color such as #ffcc00.` : `“${name}” goes from ${min} to ${max}.`)
    const local = round(at - item.start)
    if (local < -0.001 || local > item.length + 0.001) fail(`${at}s is outside ${item.id}, which is on from ${round(item.start)}s to ${round(item.start + item.length)}s.`)
    const curve = ease ? CURVE_PRESETS[ease] : undefined
    return { at: Math.max(0, local), v, ...(curve ? { curve } : {}) }
  }).sort((a, b) => a.at - b.at)
  if (keys.some((key, index) => index && key.at - keys[index - 1].at < SAME_KEY)) fail('Two of those keyframes are at the same moment.')
  const { [name]: _old, ...rest } = item.props?.keys ?? {}
  const next: Keys = keys.length ? { ...rest, [name]: keys } : rest
  return setProps(doc, item.id, { keys: Object.keys(next).length ? next : undefined })
}

export function motionActions({ itemParams, at, choose, num, str, flag, oneOf, has, targetItem }: Reading): ActionDef[] {
  const property = choose('property', 'Only this property, such as opacity', [...Object.keys(CHANNELS)], true)
  const seen = (ctx: ActionContext, args: Args) => { const item = targetItem(ctx, args); return item.kind === 'audio' ? fail('Sound has no picture to animate.') : item }
  const local = (ctx: ActionContext, args: Args, item: Item) => num(args, 'at', ctx.time) - item.start
  return [
    {
      id: 'add-keyframe', label: 'Add a keyframe', group: 'Motion', keys: ['k'], needs: 'item', keywords: 'animate motion position scale',
      description: 'Record position, scale, rotation and opacity, or one property, at a time. Then change it at another time.',
      params: [...itemParams, at(), property, { name: 'value', type: 'text', hint: 'What the property is then; what it is now when left out', optional: true }],
      run: (ctx, args) => {
        const item = seen(ctx, args)
        const time = round(Math.min(item.length, Math.max(0, local(ctx, args, item))))
        const can = channelsFor(item)
        const names = has(args, 'property') ? [str(args, 'property')] : item.kind === 'layer' ? can : [...PLACE]
        for (const name of names) if (!can.includes(name)) fail(`This item cannot change “${name}” over time. It can change ${can.join(', ')}.`)
        if (has(args, 'value') && !has(args, 'property')) fail('Say which property has that value.')
        const old = item.props?.keys
        if (!has(args, 'value') && names.every(name => old?.[name]?.some(key => Math.abs(key.at - time) < SAME_KEY))) fail('There is already a keyframe here.')
        const keys = names.reduce<Keys | undefined>((made, name) => {
          const plain = CHANNELS[name].min === undefined
          const v = has(args, 'value') ? plain ? str(args, 'value').toLowerCase() : num(args, 'value') : channelAt(item, name, time)
          return fits(name, v) ? putKey(made, name, { at: time, v }) : fail(plain ? 'Give a color such as #ffcc00.' : `“${name}” goes from ${CHANNELS[name].min} to ${CHANNELS[name].max}.`)
        }, old)
        return setProps(ctx.doc, item.id, { keys })
      },
    },
    {
      id: 'remove-keyframe', label: 'Remove a keyframe', group: 'Motion', needs: 'item',
      description: 'Remove the keyframes at a time (the playhead when left out), of one property or all. With none left it stops changing.', params: [...itemParams, at(), property],
      run: (ctx, args) => {
        const item = seen(ctx, args)
        const old = item.props?.keys, time = local(ctx, args, item)
        const names = has(args, 'property') ? [str(args, 'property')] : undefined
        const keys = dropKeys(old, time, names, 0.05)
        if (JSON.stringify(keys) === JSON.stringify(old)) fail('There is no keyframe there.')
        // What no longer changes stays as it was at that moment, so nothing jumps back.
        const last = Object.keys(old!).filter(name => !keys?.[name])
        const props: Props = { keys }
        for (const name of last) if ((PLACE as readonly string[]).includes(name)) { const value = position(item.props!, time)[name as 'x']; if (Math.abs(value) <= 400 && value !== baseValue(item, name)) props[name as 'x'] = name === 'x' || name === 'y' ? Math.max(-100, Math.min(100, value)) : name === 'rotation' ? ((value + 180) % 360 + 360) % 360 - 180 : value }
        return setProps(ctx.doc, item.id, props)
      },
    },
    {
      id: 'set-curve', label: 'Shape the motion between keyframes', group: 'Motion', needs: 'item', keywords: 'ease bezier curve smooth bounce',
      description: 'Choose how the motion eases from a keyframe to the next: a preset, or four numbers for a Bézier curve (x1, y1, x2, y2). Works on the stretch the time falls in, for one property or all.',
      params: [...itemParams, at(), property, choose('preset', 'Easing preset', Object.keys(CURVE_PRESETS), true), { name: 'x1', type: 'number', hint: '0 to 1', optional: true, min: 0, max: 1 }, { name: 'y1', type: 'number', hint: '-2 to 3', optional: true, min: -2, max: 3 },
        { name: 'x2', type: 'number', hint: '0 to 1', optional: true, min: 0, max: 1 }, { name: 'y2', type: 'number', hint: '-2 to 3', optional: true, min: -2, max: 3 }],
      run: (ctx, args) => {
        const item = seen(ctx, args)
        const names = Object.entries(item.props?.keys ?? {}).filter(([name, list]) => list.length > 1 && (!has(args, 'property') || name === str(args, 'property'))).map(([name]) => name)
        if (!names.length) fail('Add at least two keyframes first.')
        const time = local(ctx, args, item)
        const curve: Curve | undefined = has(args, 'preset') ? CURVE_PRESETS[oneOf(args, 'preset', Object.keys(CURVE_PRESETS))]
          : parseCurve([num(args, 'x1'), num(args, 'y1'), num(args, 'x2'), num(args, 'y2')]) ?? fail('A curve needs x1 and x2 from 0 to 1 and y1 and y2 from -2 to 3.')
        const keys = { ...item.props!.keys! }
        for (const name of names) {
          const list = keys[name]
          const index = Math.min(list.length - 2, Math.max(0, list.filter(key => key.at <= time + 1e-6).length - 1))
          keys[name] = list.map((key, n) => { if (n !== index) return key; const { curve: _old, ...rest } = key; return { ...rest, ...(curve ? { curve } : {}) } })
        }
        return JSON.stringify(keys) === JSON.stringify(item.props!.keys) ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { keys })
      },
    },
    {
      id: 'set-move', label: 'Animate with a move', group: 'Motion', needs: 'item', keywords: 'animation entrance exit loop slide fade pop typewriter letters bounce float pulse',
      description: 'Give a picture, text or shape a ready move for arriving, leaving or while it is on screen, or change the one it has: what you leave out stays. Prefer this to keyframes. '
        + `Arrive and leave: ${Object.entries(PASSES).map(([name, kind]) => `${name} (${kind.hint.toLowerCase()})`).join(', ')}. Loop: ${Object.entries(LOOPS).map(([name, kind]) => `${name} (${kind.hint.toLowerCase()})`).join(', ')}.`,
      params: [...itemParams, choose('when', 'Which of the three', WHENS), choose('move', 'Name of the move, or None to take it away', MOVE_NAMES, true),
        { name: 'length', type: 'number', hint: 'Seconds it takes, or one round of a loop', optional: true, min: 0.02, max: 60 }, { name: 'strength', type: 'number', hint: 'How far or strong, 0 to 100', optional: true, min: 0, max: 100 },
        choose('pace', 'How it speeds up and settles', PACES, true), choose('side', 'The side it comes from or goes to', SIDES, true),
        choose('by', 'For a text: move it whole or part after part', PARTS, true), { name: 'gap', type: 'number', hint: 'Seconds between the parts', optional: true, min: 0, max: 5 },
        { name: 'at', type: 'number', hint: 'Second on the timeline when it is in place, or begins to leave', optional: true, min: 0 },
        { name: 'beats', type: 'text', hint: 'For a loop: seconds on the timeline to move on, from find-beats, or none', optional: true },
        { name: 'sound', type: 'text', hint: 'For beats: id of the sound they are from', optional: true }],
      run: (ctx, args) => {
        const item = seen(ctx, args)
        const phase = WHEN[oneOf(args, 'when', WHENS)]
        let beats: number[] | undefined
        if (has(args, 'beats')) {
          if (phase !== 'loop') fail('Beats are for a loop.')
          const said = str(args, 'beats')
          beats = said.toLowerCase() === 'none' ? [] : numbers(said).map(beat => round(beat - item.start)).filter(beat => beat >= 0 && beat < item.length)
          if (said.toLowerCase() !== 'none' && !beats.length) fail('None of those beats fall while the item is on screen.')
        }
        let sound: string | undefined
        if (beats?.length) {
          const under = ctx.doc.items.flatMap(other => other.kind === 'audio' && other.start < item.start + item.length && other.start + other.length > item.start ? [other.media] : [])
          const named = has(args, 'sound') ? findItem(ctx.doc, str(args, 'sound')) ?? fail(`There is no item ${str(args, 'sound')} in this edit.`) : undefined
          if (named && named.kind !== 'audio') fail(`${named.id} is not a sound.`)
          sound = named?.kind === 'audio' ? named.media : new Set(under).size === 1 ? under[0] : undefined
        }
        const patch = movePatch(item, phase, {
          ...(has(args, 'move') ? { kind: oneOf(args, 'move', MOVE_NAMES) } : {}), ...(has(args, 'length') ? { length: num(args, 'length') } : {}), ...(has(args, 'strength') ? { strength: num(args, 'strength') } : {}),
          ...(has(args, 'pace') ? { pace: oneOf(args, 'pace', PACES) } : {}), ...(has(args, 'side') ? { side: oneOf(args, 'side', SIDES) } : {}), ...(has(args, 'by') ? { by: oneOf(args, 'by', PARTS) } : {}),
          ...(has(args, 'gap') ? { gap: num(args, 'gap') } : {}), ...(has(args, 'at') ? { at: num(args, 'at') - item.start } : {}), ...(beats ? { beats, sound } : {}),
        })
        const next = setProps(ctx.doc, item.id, patch)
        return JSON.stringify(findItem(next, item.id)) === JSON.stringify(item) ? fail('Nothing changed.') : next
      },
    },
    {
      id: 'move-to-keyframes', label: 'Turn a move into keyframes', group: 'Motion', needs: 'item', keywords: 'bake convert animation',
      description: 'Write a move out as keyframes, to change it point by point. Not for moves by letters, words or lines.', params: [...itemParams, choose('when', 'Which of the three', WHENS)],
      run: (ctx, args) => { const item = seen(ctx, args); return setProps(ctx.doc, item.id, bakeMove(ctx.doc, item, WHEN[oneOf(args, 'when', WHENS)])) },
    },
    {
      id: 'set-path', label: 'Move along a curved path', group: 'Motion', needs: 'item', keywords: 'motion path curve arc fly',
      description: 'Send an item along a smooth curve through points, in place of its position. Points are percent of the frame from its middle: -50,0 is the left edge, 0,-50 the top. What you leave out stays. Use off: true to remove it.',
      params: [...itemParams, { name: 'points', type: 'text', hint: '2 to 20 points in order, such as -60,20; 0,-25; 40,10', optional: true }, at('Second on the timeline when it sets off'),
        { name: 'length', type: 'number', hint: 'Seconds it takes', optional: true, min: 0.02 }, choose('pace', 'How it speeds up and settles', PACES, true),
        { name: 'turn', type: 'flag', hint: 'true to face where it is going', optional: true }, { name: 'off', type: 'flag', hint: 'true to remove the path', optional: true }],
      run: (ctx, args) => {
        const item = seen(ctx, args)
        if (item.kind === 'layer') fail('An effect layer has no place to move.')
        const old = item.props?.path
        if (flag(args, 'off', false)) return old ? setProps(ctx.doc, item.id, { path: undefined }) : fail('It has no path.')
        const { x, y } = position(item.props ?? {}, 0)
        const base = old ?? newPath(x, y, item.length)
        const points = has(args, 'points') ? str(args, 'points').split(/[;|]/).map(point => numbers(point)).filter(point => point.length) : base.points
        const path = parsePath({ points, start: has(args, 'at') ? round(num(args, 'at') - item.start) : base.start, length: num(args, 'length', base.length), pace: oneOf(args, 'pace', PACES, base.pace), turn: flag(args, 'turn', !!base.turn) })
          ?? fail('A path needs 2 to 20 points, each two numbers from -200 to 200.')
        return JSON.stringify(path) === JSON.stringify(old) ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { path })
      },
    },
    {
      id: 'set-motion-blur', label: 'Blur what moves', group: 'Motion', needs: 'item', keywords: 'motion blur shutter',
      description: 'Smear an item while it moves, as a camera does. 0 turns it off, 50 looks natural. Slows the export.', params: [...itemParams, { name: 'amount', type: 'number', hint: '0 to 100', min: 0, max: 100 }],
      run: (ctx, args) => {
        const item = seen(ctx, args), amount = num(args, 'amount')
        if (amount < 0 || amount > 100) fail('“amount” goes from 0 to 100.')
        if (item.kind === 'layer') fail('An effect layer does not move.')
        return (item.props?.motionBlur ?? 0) === amount ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { motionBlur: amount || undefined })
      },
    },
    {
      id: 'follow', label: 'Follow another item', group: 'Motion', needs: 'item', keywords: 'parent attach pin stick to together',
      description: 'Make an item move, turn and grow with another one from where both are now. Use none to let it go. With fade it also takes the opacity, as one group.',
      params: [...itemParams, { name: 'leader', type: 'text', hint: 'Id of the item to follow, or none' }, { name: 'fade', type: 'flag', hint: 'true to fade with it too', optional: true }],
      run: (ctx, args) => {
        const item = seen(ctx, args), name = str(args, 'leader')
        if (name.toLowerCase() === 'none') return item.props?.follow ? setProps(ctx.doc, item.id, releasePatch(ctx.doc, item, Math.min(Math.max(ctx.time, item.start), item.start + item.length))) : fail('It follows nothing.')
        const leader = findItem(ctx.doc, name) ?? fail(`There is no item ${name} in this edit.`)
        return setProps(ctx.doc, item.id, followPatch(ctx.doc, item, leader, Math.min(Math.max(ctx.time, item.start), item.start + item.length), flag(args, 'fade', false)))
      },
    },
    {
      id: 'group', label: 'Group or ungroup the selection', group: 'Motion', keys: ['ctrl+g'], needs: 'selection2', keywords: 'together parent',
      description: 'Move, turn, grow and fade the selected items as one, led by the first. Grouping a group again takes it apart.', params: [{ name: 'items', type: 'text', hint: 'Comma separated item ids, the leader first; the selection when left out', optional: true }],
      run: (ctx, args) => {
        const asked = has(args, 'items') ? str(args, 'items').split(',').map(id => id.trim()).filter(Boolean) : [...ctx.selection]
        const ids = [...new Set([...asked, ...selectionIds(ctx.doc, asked)])]
        const items = ids.map(id => findItem(ctx.doc, id) ?? fail(`There is no item ${id} in this edit.`)).filter(item => item.kind !== 'audio' && item.kind !== 'layer')
        if (items.length < 2) fail('Select two or more pictures, texts or shapes to group.')
        const roots = new Set(items.map(item => item.props?.partOf ?? item.id))
        const inside = items.filter(item => item.props?.follow?.fade && roots.has(item.props.follow.item))
        if (inside.length === items.length - 1) {
          const free = inside.reduce((doc, item) => setProps(doc, item.id, releasePatch(ctx.doc, item, ctx.time)), ctx.doc)
          return { ...free, items: free.items.map(item => { if (!ids.includes(item.id) || !item.link) return item; const { link: _link, ...rest } = item; return rest as Item }) }
        }
        // The one the others follow already goes on leading.
        const leader = items.find(item => items.some(other => other.props?.follow?.item === (item.props?.partOf ?? item.id)) && !item.props?.follow) ?? items[0]
        const linked = new Set(items.map(item => item.link))
        const tied = linked.size === 1 && !linked.has(undefined) ? ctx.doc : linkItems(ctx.doc, items.map(item => item.id))
        return items.filter(item => item !== leader).reduce((doc, item) => setProps(doc, item.id, followPatch(doc, findItem(doc, item.id)!, findItem(doc, leader.id), ctx.time, true)), tied)
      },
    },
    {
      id: 'stagger', label: 'Arrive one after another', group: 'Motion', needs: 'selection2', keywords: 'cascade sequence delay list bullets',
      description: 'Make several items arrive one after another, in the order they start and are read.',
      params: [{ name: 'items', type: 'text', hint: 'Comma separated item ids; the selection when left out', optional: true }, choose('move', 'How they arrive; Rise when left out', Object.keys(PASSES), true),
        { name: 'gap', type: 'number', hint: 'Seconds between them; 0.15 when left out', optional: true, min: 0, max: 5 }],
      run: (ctx, args) => {
        const ids = has(args, 'items') ? str(args, 'items').split(',').map(id => id.trim()).filter(Boolean) : [...ctx.selection]
        const all = [...new Set(ids)].map(id => findItem(ctx.doc, id) ?? fail(`There is no item ${id} in this edit.`)).filter(item => item.kind !== 'audio' && item.kind !== 'layer')
        // What follows another of them arrives with it.
        const own = all.filter(item => !all.some(other => other !== item && item.props?.follow?.item === (other.props?.partOf ?? other.id)))
        if (own.length < 2) fail(all.length > 1 ? 'These move as one group, so they arrive together. Ungroup them first.' : 'Select two or more pictures, texts or shapes.')
        const next = cascade(ctx.doc, own, has(args, 'move') ? oneOf(args, 'move', Object.keys(PASSES)) : undefined, num(args, 'gap', 0.15)).reduce((doc, [item, props]) => setProps(doc, item.id, props), ctx.doc)
        return JSON.stringify(next.items) === JSON.stringify(ctx.doc.items) ? fail('Nothing changed.') : next
      },
    },
    {
      id: 'use-move', label: 'Use a move of your own', group: 'Motion', needs: 'item', keywords: 'saved animation preset',
      description: 'Give an item a whole animation the person saved under a name, in place of the movement it has.', params: [...itemParams, { name: 'name', type: 'text', hint: 'Name of the saved move' }],
      run: (ctx, args) => {
        const item = seen(ctx, args), name = str(args, 'name')
        const saved = ownMoves().find(move => move.name.toLowerCase() === name.toLowerCase()) ?? fail(ownMoves().length ? `There is no saved move “${name}”. There are: ${ownMoves().map(move => move.name).join(', ')}.` : 'No moves have been saved yet.')
        return setProps(ctx.doc, item.id, useMove(item, saved))
      },
    },
    {
      id: 'clear-motion', label: 'Stop all movement', group: 'Motion', needs: 'item', keywords: 'remove animation reset still',
      description: 'Take every move, keyframe, path and motion blur away from an item. It stays where its settings put it.', params: itemParams,
      run: (ctx, args) => {
        const item = seen(ctx, args), p = item.props
        if (!p?.keys && !p?.path && !p?.motionBlur && !p?.moves && !arrivalOf(p)) fail('Nothing moves in this item.')
        return setProps(ctx.doc, item.id, { keys: undefined, moves: undefined, path: undefined, motionBlur: undefined, animation: undefined })
      },
    },
  ]
}

/** What moves in an item, in a few words for the assistant. */
export function motionSummary(item: Item): string {
  const p = item.props
  const arrive = arrivalOf(p)
  const by = (part?: string) => part ? ` by ${part.toLowerCase()}` : ''
  return [
    arrive && `arrives with ${arrive.kind}${by(arrive.by)}`, p?.moves?.out && `leaves with ${p.moves.out.kind}${by(p.moves.out.by)}`, p?.moves?.loop && `keeps moving with ${p.moves.loop.kind}${p.moves.loop.beats ? ' on beats' : ''}`,
    p?.keys && `keyframes on ${Object.keys(p.keys).join(', ')}`, p?.path && 'moves along a path', p?.motionBlur && `motion blur ${p.motionBlur}%`, p?.follow && `follows ${p.follow.item}`,
  ].filter(Boolean).join(', ')
}

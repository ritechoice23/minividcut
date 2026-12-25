import { useEffect, useState, useLayoutEffect, useRef } from 'react'
import {
  musicBeats,
  changes,
  matchedTime,
  parseRequest,
  validate,
  type Pin,
  type Frame,
  type Request,
} from './edit-director'
import { recipes, type Recipe } from './edit-styles'
import { type EditDocument as Doc } from './edit-doc'
import { toolDraft, tools as quickTools } from './edit-tools'
import { hearEdit } from './hearing'
import { presets } from './edit-director'
import { shotCommand } from './edit-shotops'
import { settleMotion } from './edit-motion'
import { useEditPlayback } from './useEditPlayback'

type Version = { draft: Doc; recipe: Recipe }
type Update = Frame & { versions?: Version[]; recipe?: Recipe }
function* alternatives(source: Doc, q: Request, choices: Recipe[]): Generator<Update> {
  const versions: Version[] = []
  for (const recipe of choices) {
    let draft = source
    for (const frame of changes(source, { ...q, recipe })) {
      draft = frame.draft
      yield { ...frame, recipe }
    }
    versions.push({ recipe, draft })
  }
  if (versions.every((v) => v.draft === source)) throw Error('No available changes on this selection.')
  yield { ...versions[0], versions, label: 'Compare cuts', at: 0, until: 0 }
}
type Run = {
  prior?: Run
  fast?: boolean
  beats?: boolean
  base: Doc
  draft: Doc
  stream?: Generator<Update>
  frame?: Frame
  step: number
  paused: boolean
  before: boolean
  versions: Version[]
  index: number
  recipe?: Recipe
  target?: number
  label: string
  /** The assistant's part in this preview: whose request, what it started from and what it last showed. */
  ai?: { job: number; from: Doc; prior?: Run; shown: Doc; live: boolean }
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
export function useDirector(
  doc: Doc | null,
  fallback: Doc | null,
  enabled: boolean,
  styles: boolean,
  hidden: boolean,
  peaks: Record<string, number[]>,
) {
  const [state, set] = useState<Run>()
  const [pins, lock] = useState<Pin[]>([])
  const [error, report] = useState('')
  const [batch, rotate] = useState(0)
  const [log, update] = useState<{ id: number; text: string }[]>([])
  const lines = useRef(0)
  const [tab, open] = useState('Scenes')
  const run = enabled && state?.base === doc ? state : undefined
  const screen = run && !run.before ? run.draft : fallback
  // An answer arrives between renders, so the assistant's drafts go through what is open right now.
  const now = useRef({ run, doc, enabled })
  now.current = { run, doc, enabled }
  const answered = useRef(new Set<number>())
  const playback = useEditPlayback(screen)
  const { seek, time, pause } = playback
  // Seeking before the new document reaches the player clamps long revisions to the previous duration.
  const pending = useRef<number | null>(null)
  const move = (at: number) => {
    pending.current = at
  }
  useLayoutEffect(() => {
    const at = pending.current
    pending.current = null
    if (at !== null) seek(at)
  }, [state, seek])
  const add = (text: string) => { const id = ++lines.current; update((old) => [...old.slice(-15), { id, text }]) }
  useEffect(() => {
    set(undefined)
    report('')
    lock([])
    if (!styles || tab === 'Save') open('Scenes')
  }, [doc, enabled, styles])
  useEffect(() => {
    update([])
    rotate(0)
    open('Scenes')
  }, [doc?.id])
  useEffect(() => {
    if (!run?.stream || run.paused || run.before || hidden) return
    // Publish only complete, validated operations. Yield between steps so playback and Stop remain responsive.
    const timer = setTimeout(
      () => {
        try {
          const { value, done } = run.stream!.next()
          if (done) {
            if (!run.step) {
              report('No change was possible. Check shot lengths, speech and locks.')
              set(run.prior)
            } else set({ ...run, stream: undefined, prior: undefined })
            return
          }
          const frame = value
          const ready = frame.versions
          set({
            ...run,
            draft: frame.draft,
            frame: ready ? undefined : frame,
            step: run.step + 1,
            ...(frame.recipe ? { recipe: frame.recipe, label: frame.recipe.name } : {}),
            ...(ready ? { versions: ready, index: 0, stream: undefined, prior: undefined, fast: false } : {}),
          })
          // Follow the change only when the playhead is not already inside it, so a person
          // watching one shot is not dragged to the start of every later step.
          if (!playback.playing && !(time >= frame.at && time <= frame.until)) move(frame.at)
        } catch (e) {
          set(run.prior)
          report(message(e))
        }
      },
      run.fast
        ? Math.min(45, 1200 / run.base.items.length)
        : run.step
          ? Math.max(24, Math.min(260, 6000 / run.base.items.length))
          : 0,
    )
    return () => clearTimeout(timer)
  }, [run, hidden, playback.playing, seek])
  const stop = () => {
    if (run && !run.before) move(matchedTime(run.draft, run.base, time))
    set(undefined)
    report('')
    lock([])
    if (tab === 'Save') open('Scenes')
    add('✓ Preview discarded')
  }
  /**
   * Ends a stream at the draft already shown, keeping it as an editable preview.
   * Used when the person grabs the timeline or switches mode mid-stream: the steps
   * already applied stay, the rest are dropped, and nothing is silently lost.
   */
  const settle = () => {
    if (!run || (!run.stream && !run.before)) return
    set({ ...run, stream: undefined, prior: undefined, paused: false, before: false, frame: undefined })
    add('✓ Preview paused at the current changes')
  }
  /**
   * Shows a finished draft (a quick tool, badge or assistant result) as an ordinary preview:
   * the same keep, discard, compare and hand-editing as any streamed one.
   */
  const present = (draft: Doc, label: string) => {
    if (!doc || !enabled || run) return false
    try {
      if (!validate(doc, draft, [])) throw Error('No change was possible.')
    } catch (e) {
      report(message(e))
      return false
    }
    pause()
    report('')
    add('Preview · ' + label)
    set({ base: doc, draft, step: 1, paused: false, before: false, versions: [], index: -1, label })
    return true
  }
  /**
   * Shows the assistant's draft for one request, again and again while it is being written. `from` is the
   * document the request was made on. Returns false once this preview is no longer the request's to change:
   * the person edited it, kept it, discarded it or asked for something else. A `pick` is the person choosing
   * among finished changes, which may bring a discarded preview back.
   */
  const stage = (job: number, from: Doc, draft: Doc, label: string, how: 'live' | 'done' | 'pick') => {
    const live = how === 'live'
    const { run: open, doc: saved, enabled: on } = now.current
    if (!on || !saved || open?.stream || open?.before) return false
    const mine = open?.ai?.job === job ? open.ai : undefined
    if (mine ? open!.draft !== mine.shown : (how !== 'pick' && answered.current.has(job)) || (open?.draft ?? saved) !== from) return false
    const prior = mine ? mine.prior : open
    if (draft === from) {
      // Nothing to show (yet, or any more): back to what was there before the request.
      if (mine) { answered.current.delete(job); now.current.run = prior; set(prior) }
      return true
    }
    if (!mine) { answered.current.add(job); pause(); report('') }
    const before = open?.draft ?? saved
    const old = new Map(before.items.map((item) => [item.id, item]))
    const touched = draft.items.filter((item) => JSON.stringify(old.get(item.id)) !== JSON.stringify(item)).sort((a, b) => a.start - b.start)[0]
    const next: Run = {
      ...(open ?? { base: saved, versions: [], index: -1 }),
      paused: false,
      before: false,
      step: (open?.step ?? 0) + (before === draft ? 0 : 1),
      draft,
      label,
      versions: (open?.versions ?? []).map((version, at) => (at === open!.index ? { ...version, draft } : version)),
      frame: live && touched ? { draft, label, at: touched.start, until: touched.start + touched.length } : undefined,
      ai: { job, from, prior, shown: draft, live },
    }
    if (screen && !playback.playing) move(live && touched && !(time >= touched.start && time <= touched.start + touched.length) ? touched.start : matchedTime(before, draft, time))
    now.current.run = next
    set(next)
    return true
  }
  /** The request was stopped: what it already did stays, as an ordinary preview. */
  const rest = (job: number) => {
    const { run: open } = now.current
    if (open?.ai?.job !== job || !open.ai.live) return
    const next = { ...open, frame: undefined, ai: { ...open.ai, live: false } }
    now.current.run = next
    set(next)
  }
  /** Takes back the assistant's last answer and keeps the preview it was added to. */
  const back = () => {
    if (!run?.ai) return false
    move(matchedTime(run.draft, run.ai.prior?.draft ?? run.base, time))
    set(run.ai.prior)
    add('✓ Took back the last change')
    return true
  }
  const choose = (index: number) => {
    if (!run || !screen || run.stream) return false
    const v = run.versions[index]
    if (!v) return false
    try {
      validate(run.draft, v.draft, pins)
    } catch (e) {
      report(message(e))
      return false
    }
    move(matchedTime(screen, v.draft, time))
    report('')
    set({ ...run, ...v, index, label: v.recipe.name, before: false, frame: undefined })
    return true
  }
  const compare = () => {
    if (!run || !screen) return
    move(matchedTime(screen, run.before ? run.draft : run.base, time))
    set({ ...run, before: !run.before })
  }
  const start = (label: string, q: Request, choices: Recipe[], index?: number) => {
    if (!doc) return
    if (!styles && (choices.length || q.rhythm !== undefined)) throw Error('Editing styles are disabled in settings.')
    const recipe = choices[0]
    const selected = index !== undefined ? run?.versions[index] : undefined
    const initial = selected?.draft ?? (recipe && !pins.length ? doc : (run?.draft ?? doc))
    if (run?.before) throw Error('Return to the preview before requesting changes.')
    if (run && initial !== run.draft) validate(run.draft, initial, pins)
    const versions = run?.versions ?? []
    const timing = q.rhythm === undefined ? undefined : run?.versions[q.rhythm]?.draft
    q = {
      ...q,
      beats: musicBeats(initial, peaks),
      timing: timing ? new Map(timing.items.map((i) => [i.id, i.length])) : undefined,
    }
    pause()
    report('')
    lock(q.pins)
    add(label)
    const common = {
      base: doc,
      beats: !!q.beats?.length,
      prior: run?.stream ? run.prior : run,
      before: false,
      paused: false,
      step: 0,
      versions,
      index: index ?? -1,
      target: q.target ?? run?.target,
    }
    if (choices.length > 1) {
      seek(0)
      set({
        ...common,
        draft: initial,
        versions: [],
        fast: true,
        recipe,
        label: recipe.name,
        stream: alternatives(initial, q, choices),
      })
      open('Styles')
    } else if (selected && !q.rhythmOnly && !q.quieter && !q.hold && !recipe) {
      set({ ...common, ...selected, prior: undefined, label: selected.recipe.name })
    } else {
      const look = recipe ?? selected?.recipe ?? run?.recipe
      const treatment = look && q.pace ? { ...look, shot: q.pace } : look
      set({
        ...common,
        draft: initial,
        index: -1,
        label: treatment?.name ?? 'Custom edit',
        recipe: treatment,
        stream: changes(initial, { ...q, recipe }),
      })
    }
  }
  const amend = (changed: Doc, label: string) => {
    if (!run || run.stream || run.before) return false
    const draft = settleMotion(run.draft, changed)
    try {
      if (!validate(run.draft, draft, pins)) throw Error('This change is already in the preview.')
      if (!validate(run.base, draft, [])) throw Error('This returns to the original. Discard the preview to revert.')
      const versions = run.versions.map((v, i) => (i === run.index ? { ...v, draft } : v))
      set({ ...run, draft, versions, label, frame: undefined, ai: undefined })
      report('')
      add('✓ Preview · ' + label)
      return true
    } catch (e) {
      report(message(e))
      return false
    }
  }
  const ask = (text: string, scope?: string) => {
    if (!doc) return false
    try {
      const command = text
        .toLowerCase()
        .trim()
        .replace(/[.!?]+$/, '')
      const saved = command.match(/^(?:use|apply|preview) (?:my )?preset (.+)$/)
      if (saved) {
        const recipe = presets().find((r) => r.name.toLowerCase() === saved[1])
        if (!recipe) throw Error('No saved preset with that name. Check My presets.')
        start(text, { scope, pins }, [recipe])
        return true
      }
      const tool = run && quickTools.find((t) => t.name.toLowerCase() === command)
      if (run && tool) {
        if (run.stream || run.before) throw Error('Finish the preview and return to the edited view first.')
        if (tool.name === 'Tighten speech') void hearEdit(run.draft).then(heard => {
          // Something else may have been previewed, kept or discarded while the sound was measured.
          if (now.current.run !== run) return
          try { amend(toolDraft(run.draft, tool.name, null, heard), tool.name) } catch (e) { report(e instanceof Error ? e.message : String(e)) }
        })
        else amend(toolDraft(run.draft, tool.name, scope ?? null), tool.name)
        return true
      }
      const pick = command.match(/^(play|show|preview|use) (?:cut |version )?([abc])$/)
      if (run && pick) {
        if (run.stream || !run.versions.length) throw Error('Finish creating variations before switching cuts.')
        if (choose('abc'.indexOf(pick[2])) && pick[1] === 'play') playback.play()
        return true
      }
      if (run && /^(stop|discard|cancel)( the)?( edit| preview| changes)?$/.test(command)) {
        stop()
        return true
      }
      if (run && /^(compare|before|show original|back to preview)$/.test(command)) {
        if (command === 'compare' || run.before === (command === 'back to preview')) compare()
        return true
      }
      if (run?.ai && /^(undo|undo (that|it|the last (one|change))|take (that|it) back|go back)$/.test(command)) return back()
      if (run?.stream && /^(pause|resume)( edits| editing)?$/.test(command)) {
        set({ ...run, before: false, paused: command.startsWith('pause') })
        return true
      }
      if (/^try (3|three) more/i.test(text)) {
        more(scope)
        return true
      }
      const op = shotCommand(run?.draft ?? doc, text, time, scope)
      if (op) {
        if (run?.stream || run?.before) throw Error('Finish the preview and return to the edited view first.')
        if (run) amend(op.draft, op.label)
        else if (!present(op.draft, op.label)) return true
        return true
      }
      const request = parseRequest(text, run?.draft ?? doc, time, scope, pins, run?.versions.map((v) => v.recipe) ?? [])
      if (!request) {
        if (run?.stream || run?.before) throw Error('Finish the preview and return to the edited view first.')
        return false
      }
      start(text, request.options, request.choices, request.index)
    } catch (e) {
      report(message(e))
    }
    return true
  }
  const style = (r: Recipe, scope?: string) => {
    try {
      start('Preview ' + r.name, { pins, scope }, [r])
    } catch (e) {
      report(message(e))
    }
  }
  const more = (scope?: string) => {
    const n = (batch + 3) % recipes.length
    rotate(n)
    try {
      start('Try three more cuts', { pins, scope, target: run?.target }, [...recipes, ...recipes].slice(n, n + 3))
    } catch (e) {
      report(message(e))
    }
  }
  const revisit = (draft: Doc, label: string) => {
    if (!doc || run) return
    try {
      if (!validate(doc, draft, pins)) throw Error('Already showing this revision.')
      pause()
      report('')
      set({ base: doc, draft, label, before: false, step: 0, versions: [], paused: false, index: -1 })
    } catch (e) {
      report(message(e))
    }
  }
  return {
    screen,
    playback,
    run,
    error,
    report,
    pins,
    lock,
    tab,
    open,
    ask,
    style,
    more,
    choose,
    stop,
    settle,
    present,
    stage,
    rest,
    back,
    compare,
    log,
    add,
    revisit,
    amend,
    clear: () => {
      update([])
      report('')
      lock([])
    },
    finish: () => {
      set(undefined)
      report('')
      open('Scenes')
    },
    toggle: () => {
      if (run) set({ ...run, paused: !run.paused })
    },
  }
}
export type Director = ReturnType<typeof useDirector>

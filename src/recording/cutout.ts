import { Channel, invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'

/** What goes behind the person. Images and videos are named by the id the library gave them. */
export type Backdrop =
  | { kind: 'colour'; colour: [number, number, number] }
  | { kind: 'blur'; amount: number }
  | { kind: 'image'; id: string }
  | { kind: 'video'; id: string }

export type CutoutMode = 'off' | 'ai' | 'key'
export type Effort = 'auto' | 'quality' | 'fast'

export type Cutout = {
  mode: CutoutMode; backdrop: Backdrop
  /** A model's id. Empty means the one recommended for this computer. */
  model: string
  /** Shrinks (below 0) or grows (above 0) the outline, -1 to 1. */
  edge: number; softness: number
  key: [number, number, number]; tolerance: number
  effort: Effort; showMask: boolean
}

export const NO_CUTOUT: Cutout = {
  mode: 'off', backdrop: { kind: 'blur', amount: .6 }, model: '', edge: 0, softness: .4,
  key: [0, 177, 64], tolerance: .35, effort: 'auto', showMask: false,
}

export type CutoutStatus = {
  state: 'starting' | 'ready' | 'missing' | 'slow' | 'failed'
  message: string; model: string; onCard: boolean
  /** Milliseconds for one outline, and how many are made a second. */
  ms: number; rate: number; level: number
}

export type ModelInfo = {
  id: string; name: string; tagline: string; kind: 'selfie' | 'modnet' | 'rvm'
  bytes: number; installed: boolean; licence: string; copyleft: boolean
  steadiness: number; edges: number; hair: number; busy: number
  gpu: boolean; referenceMs: number; width: number; height: number
}

export type Overview = {
  models: ModelInfo[]; supported: boolean; runtimeInstalled: boolean; runtimeBytes: number
  cores: number; accelerator: string; accelerated: boolean | null; recommended: string
}

export type Timing = { id: string; processorMs: number; cardMs: number | null; rate: number }

export type Library = { id: string; name: string; video: boolean; thumbnail: string }

export const cutoutApi = {
  overview: () => invoke<Overview>('cutout_models'),
  install: (id: string, report: (text: string) => void) => {
    const channel = new Channel<string>()
    channel.onmessage = report
    return invoke<void>('cutout_install', { id, progress: channel })
  },
  remove: (id: string) => invoke<void>('cutout_remove', { id }),
  cancel: () => invoke<void>('cutout_cancel'),
  benchmark: (id: string) => invoke<Timing>('cutout_benchmark', { id }),
  backdrops: () => invoke<Library[]>('cutout_backdrops'),
  addBackdrop: (path: string) => invoke<Library>('cutout_backdrop_add', { path }),
  removeBackdrop: (id: string) => invoke<void>('cutout_backdrop_remove', { id }),
}

export const megabytes = (bytes: number) => bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${Math.round(bytes / 1_000_000)} MB`

export const hex = ([r, g, b]: number[]) => `#${[r, g, b].map(part => Math.round(part).toString(16).padStart(2, '0')).join('')}`
export const rgb = (text: string): [number, number, number] => [1, 3, 5].map(at => parseInt(text.slice(at, at + 2), 16) || 0) as [number, number, number]

export type UseCase = 'wall' | 'busy' | 'slow' | 'best'
export const USE_CASES: { id: UseCase; label: string }[] = [
  { id: 'wall', label: 'A plain wall' }, { id: 'busy', label: 'A busy room' },
  { id: 'slow', label: 'A slow computer' }, { id: 'best', label: 'The best picture' },
]

/** How well a model suits a use, higher is better. Speed counts for everything and most for a slow computer. */
export function suitability(model: ModelInfo, use: UseCase) {
  const speed = 5 - Math.min(4, Math.log2(Math.max(1, model.referenceMs / 4)))
  const weights = {
    wall: [3, 3, 1, 0, 1], busy: [1, 3, 1, 4, 1], slow: [1, 1, 0, 0, 6], best: [3, 3, 3, 3, 0],
  }[use]
  return model.steadiness * weights[0] + model.edges * weights[1] + model.hair * weights[2] + model.busy * weights[3] + speed * weights[4]
}

/** The recommended model first, then the rest, best for the use first. */
export function rank(overview: Overview, use: UseCase) {
  const rest = overview.models.filter(model => model.id !== overview.recommended).sort((a, b) => suitability(b, use) - suitability(a, use))
  const first = overview.models.find(model => model.id === overview.recommended)
  return first ? [first, ...rest] : rest
}

export type Speed = { label: string; tone: 'good' | 'fair' | 'poor' | 'unknown'; detail: string }

/** What a model will do on this computer, from a timing if there is one and a rough guess if not. */
export function speed(model: ModelInfo, overview: Overview, timing?: Timing): Speed {
  if (timing) {
    const best = Math.min(timing.processorMs, timing.cardMs ?? Infinity)
    const rate = Math.min(60, Math.floor(1000 / Math.max(1, best)))
    const where = timing.cardMs !== null && timing.cardMs < timing.processorMs ? 'graphics card' : 'processor'
    const detail = `${Math.round(best)} ms a picture on the ${where}`
    return rate >= 25 ? { label: 'Smooth', tone: 'good', detail } : rate >= 10 ? { label: `${rate} a second`, tone: 'fair', detail } : { label: 'Too slow', tone: 'poor', detail }
  }
  const guess = model.referenceMs / Math.max(1, Math.min(overview.cores, 4) / 2) / (overview.accelerator && model.gpu ? 2.5 : 1)
  const detail = 'Not timed on this computer yet'
  return guess <= 12 ? { label: 'Smooth', tone: 'good', detail } : guess <= 45 ? { label: 'Should be fine', tone: 'fair', detail } : { label: 'May be slow', tone: 'fair', detail }
}

export type Progress = { id: string; text: string; percent: number | null }

/** The models on this computer, with download, removal and timing. Shared by every place that shows them. */
export function useCutoutModels(active = true) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [problem, setProblem] = useState('')
  const [timings, setTimings] = useState<Record<string, Timing>>({})
  const [timing, setTiming] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const refresh = useCallback(async () => {
    try { const next = await cutoutApi.overview(); if (alive.current) setOverview(next) } catch { if (alive.current) setProblem('Couldn’t check the background models.') }
  }, [])
  useEffect(() => { if (active) void refresh() }, [active, refresh])
  const install = useCallback(async (id: string) => {
    setProblem('')
    setProgress({ id, text: 'Starting the download…', percent: null })
    try {
      await cutoutApi.install(id, text => {
        const percent = text.match(/(\d+)%$/)
        if (alive.current) setProgress({ id, text, percent: percent ? Number(percent[1]) : null })
      })
    } catch (error) {
      const text = typeof error === 'string' ? error : ''
      if (alive.current && text !== 'Download canceled.') setProblem(text || 'Couldn’t download the model. Try again.')
    } finally {
      if (alive.current) setProgress(null)
      await refresh()
    }
  }, [refresh])
  const remove = useCallback(async (id: string) => {
    setProblem('')
    try { await cutoutApi.remove(id); setTimings(items => { const { [id]: _gone, ...rest } = items; return rest }) } catch (error) { setProblem(typeof error === 'string' ? error : 'Couldn’t remove the model.') }
    await refresh()
  }, [refresh])
  const cancel = useCallback(() => { void cutoutApi.cancel().catch(() => {}) }, [])
  /** Times every model that is installed, one after another. */
  const measure = useCallback(async () => {
    if (!overview) return
    setTiming(true)
    setProblem('')
    try {
      for (const model of overview.models.filter(item => item.installed)) {
        const result = await cutoutApi.benchmark(model.id)
        if (alive.current) setTimings(items => ({ ...items, [model.id]: result }))
      }
      await refresh()
    } catch (error) { if (alive.current) setProblem(typeof error === 'string' ? error : 'Couldn’t time the models.') } finally { if (alive.current) setTiming(false) }
  }, [overview, refresh])
  return { overview, progress, problem, timings, timing, install, remove, cancel, measure, refresh }
}

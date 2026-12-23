import { Channel, invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'

export * from './cutoutModel'
import type { Backdrop, Cutout, CutoutStatus, ModelInfo, Overview, Timing, Library, Speed } from './cutoutModel'

export const cutoutApi = {
  overview: () => invoke<Overview>('cutout_models'),
  install: (id: string, report: (text: string) => void) => {
    const channel = new Channel<string>()
    channel.onmessage = report
    return invoke<void>('cutout_install', { id, progress: channel })
  },
  remove: (id: string) => invoke<void>('cutout_remove', { id }),
  /** Makes a model the one every camera on automatic uses; empty goes back to the recommended one. */
  choose: (id: string) => invoke<void>('cutout_choose', { id }),
  cancel: () => invoke<void>('cutout_cancel'),
  benchmark: (id: string) => invoke<Timing>('cutout_benchmark', { id }),
  backdrops: () => invoke<Library[]>('cutout_backdrops'),
  addBackdrop: (path: string) => invoke<Library>('cutout_backdrop_add', { path }),
  removeBackdrop: (id: string) => invoke<void>('cutout_backdrop_remove', { id }),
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
  const choose = useCallback(async (id: string) => {
    setProblem('')
    try { await cutoutApi.choose(id) } catch (error) { if (alive.current) setProblem(typeof error === 'string' ? error : 'Couldn’t save the model choice.') }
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
  return { overview, progress, problem, timings, timing, install, remove, choose, cancel, measure, refresh }
}

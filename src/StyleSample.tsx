import { useEffect, useMemo, useRef } from 'react'
import { captionMap, paint } from './edit-canvas.ts'
import type { Recipe } from './edit-styles'
import { styleSample } from './style-sample.ts'

const loaded = new Map<string, Promise<HTMLImageElement>>()
const picture = (url: string) => {
  let ready = loaded.get(url)
  if (!ready) {
    ready = (async () => { const image = new Image(); image.src = url; await image.decode(); return image })()
    loaded.set(url, ready)
  }
  return ready
}

/** Stops the sample that is playing, so only one ever moves. */
let quiet: (() => void) | undefined

/** A style shown on its own scene, drawn by the renderer that draws and exports real edits. */
export function StyleSample({ recipe, playing, onStop }: { recipe: Recipe; playing: boolean; onStop?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const sample = useMemo(() => styleSample(recipe), [recipe])
  const ended = useRef(onStop)
  ended.current = onStop
  const portrait = sample.doc.format === 'portrait'
  useEffect(() => {
    let gone = false
    let frame = 0
    const stop = () => { cancelAnimationFrame(frame); gone = true; ended.current?.() }
    void Promise.all([...sample.pictures].map(async ([id, url]) => [id, await picture(url)] as const)).then(entries => {
      const context = canvas.current?.getContext('2d', { alpha: false })
      if (gone || !context) return
      const images = new Map(entries)
      const cues = captionMap(sample.doc)
      const draw = (time: number) => paint(context, sample.doc, time, id => images.get(id), cues)
      if (!playing) { draw(sample.still); return }
      quiet?.()
      quiet = stop
      const began = performance.now()
      const step = (now: number) => {
        draw(Math.max(0, now - began) / 1000 % sample.seconds)
        frame = requestAnimationFrame(step)
      }
      frame = requestAnimationFrame(step)
    }).catch(() => { /* the card keeps its name */ })
    return () => { gone = true; cancelAnimationFrame(frame); if (quiet === stop) quiet = undefined }
  }, [sample, playing])
  return <canvas ref={canvas} className="style-sample" width={portrait ? 270 : 480} height={portrait ? 480 : 270} aria-hidden="true" />
}

export const stillPreferred = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

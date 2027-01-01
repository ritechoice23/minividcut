import { useEffect, useMemo, useRef, useState } from 'react'
import { captionMap, paint } from './edit-canvas.ts'
import type { EditFormat } from './edit-doc'
import type { Recipe } from './edit-styles'
import { loadFonts } from './styles/fonts'
import { styleSample, type Sample } from './style-sample.ts'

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

/** Draws a tiny edit with the renderer that draws and exports real ones. Nothing is drawn until it scrolls into view. */
export function SampleCanvas({ sample, playing, onStop, width = 480 }: { sample: Sample; playing: boolean; onStop?: () => void; width?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [seen, see] = useState(false)
  const ended = useRef(onStop)
  ended.current = onStop
  const portrait = sample.doc.format === 'portrait'
  const long = width, short = Math.round(width * 9 / 16)
  useEffect(() => {
    if (seen || !canvas.current) return
    const watch = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) see(true) }, { rootMargin: '150px' })
    watch.observe(canvas.current)
    return () => watch.disconnect()
  }, [seen])
  useEffect(() => {
    if (!seen) return
    let gone = false
    let frame = 0
    const stop = () => { cancelAnimationFrame(frame); gone = true; ended.current?.() }
    void loadFonts(sample.doc).then(() => Promise.all([...sample.pictures].map(async ([id, url]) => [id, await picture(url)] as const))).then(entries => {
      const context = canvas.current?.getContext('2d', { alpha: false })
      if (gone || !context) return
      const images = new Map(entries)
      const cues = captionMap(sample.doc)
      const draw = (time: number) => paint(context, sample.doc, time, id => images.get(id), cues)
      if (!playing) { frame = requestAnimationFrame(() => draw(sample.still)); return }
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
  }, [sample, playing, seen])
  return <canvas ref={canvas} className="style-sample" width={portrait ? short : long} height={portrait ? long : short} aria-hidden="true" />
}

/** A style shown on its own scene. */
export function StyleSample({ recipe, playing, onStop, format }: { recipe: Recipe; playing: boolean; onStop?: () => void; format?: EditFormat }) {
  const sample = useMemo(() => styleSample(recipe, format), [recipe, format])
  return <SampleCanvas sample={sample} playing={playing} onStop={onStop} />
}

export const stillPreferred = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

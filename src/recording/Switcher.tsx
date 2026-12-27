import { useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { LayoutGrid } from 'lucide-react'
import { Thumbnail } from './Sources'
import { isPicture, type Source, type Tile } from './types'
import { typing } from './useTake'

/**
 * One button for every picture and one for the layout. A click puts that source on screen by itself,
 * before or during a take, and the layout button brings the others back as they were. The number
 * keys do the same, with 0 for the layout.
 */
export function Switcher({ sources, tiles, single, layoutName, show, layout }: {
  sources: Source[]; tiles: Tile[]; single: boolean; layoutName: string
  show: (id: string) => void; layout: () => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const pictures = sources.filter(source => isPicture(source.kind))
  const on = single ? tiles[0]?.source : undefined
  // A source with no picture would cut to black, so it waits until it is back.
  const missing = (source: Source) => Boolean(source.failure) || source.status === 'lost' || source.status === 'opening'
  const press = useRef<(event: KeyboardEvent) => void>(() => {})
  press.current = event => {
    // The strip has no box while another tab or Settings is open, and is away while arranging or cropping.
    if (!strip.current?.offsetParent || typing(event) || !/^\d$/.test(event.key)) return
    const source = pictures[Number(event.key) - 1]
    if (event.key === '0') layout()
    else if (source && !missing(source)) show(source.id)
    else return
    event.preventDefault()
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => press.current(event)
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  if (pictures.length < 2) return null
  return <div ref={strip} className="rec-switcher" role="group" aria-label="On screen" style={{ '--pictures': pictures.length } as CSSProperties}>
    <button type="button" className="rec-switch layout" aria-label={layoutName} aria-pressed={!single} title={`${single ? 'Back to' : 'Showing'} ${layoutName} (0)`} onClick={layout}>
      <LayoutGrid size={16} aria-hidden="true" /><span>{layoutName}</span></button>
    {pictures.map((source, index) => <button key={source.id} type="button" className="rec-switch" data-menu={`source:${source.id}`} aria-label={source.label} aria-pressed={on === source.id}
      disabled={missing(source) && on !== source.id} title={missing(source) ? `${source.label} has no picture right now` : `Show only ${source.label} (${index + 1})`} onClick={() => show(source.id)}>
      <Thumbnail source={source} /><kbd aria-hidden="true">{index + 1}</kbd><span>{source.label}</span></button>)}
  </div>
}

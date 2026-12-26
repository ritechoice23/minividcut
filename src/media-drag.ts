// Dragging a file from the library onto the timeline with the pointer. The browser's own drag and
// drop does not work for in-page drags in the desktop app on Windows (the window's native
// file-drop handler takes them), so the drag is followed by hand and lands as an event.

export const MEDIA_DROP = 'minividcut:media-drop'
/** Part of a file, in its own seconds. */
export type MediaPart = { from: number; length: number }
export type MediaDrop = { media: string; clientX: number; title?: string; part?: MediaPart }

/** Asks the timeline which track and time a point on one of its lanes stands for. It answers by filling `spot`. */
export const TIMELINE_SPOT = 'minividcut:timeline-spot'
export type TimelineSpot = { track: string; start: number }
export type SpotQuestion = { clientX: number; spot?: TimelineSpot }

/** How far the pointer must move before a press becomes a drag, so a plain click still clicks. */
export const DRAG_DISTANCE = 6

export const movedFar = (from: { x: number; y: number }, to: { x: number; y: number }) =>
  Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_DISTANCE

/**
 * Starts following the pointer after a press on a library row. A drag that ends over a lane (an
 * element with `data-track`) fires MEDIA_DROP on it; anywhere else it just ends.
 */
export function beginMediaDrag(down: PointerEvent, media: string, label: string, title?: string, part?: MediaPart) {
  const start = { x: down.clientX, y: down.clientY }
  let ghost: HTMLElement | null = null
  const lane = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('.et-lane[data-track]') ?? null
  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return
    if (!ghost && !movedFar(start, { x: event.clientX, y: event.clientY })) return
    if (!ghost) {
      ghost = document.createElement('div')
      ghost.className = 'media-drag-ghost'
      ghost.textContent = label
      document.body.append(ghost)
      document.body.classList.add('media-dragging')
    }
    ghost.style.transform = `translate(${event.clientX + 12}px, ${event.clientY + 12}px)`
    document.querySelectorAll('.et-lane.drop-target').forEach(el => el.classList.remove('drop-target'))
    lane(event.clientX, event.clientY)?.classList.add('drop-target')
  }
  const end = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    document.querySelectorAll('.et-lane.drop-target').forEach(el => el.classList.remove('drop-target'))
    document.body.classList.remove('media-dragging')
    const moved = ghost !== null
    ghost?.remove()
    if (!moved || event.type === 'pointercancel') return
    // Touch and pen can still send a click to the original tile after a drag.
    const suppress = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation() }
    window.addEventListener('click', suppress, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', suppress, true), 0)
    lane(event.clientX, event.clientY)?.dispatchEvent(new CustomEvent<MediaDrop>(MEDIA_DROP, { bubbles: true, detail: { media, clientX: event.clientX, title, part } }))
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}

export type Framing = 'fill' | 'fit'
export type FramePosition = { x: number; y: number }
export const CENTER: FramePosition = { x: 50, y: 50 }

export function frameTravel(width: number, height: number, aspect: number, framing: Framing): FramePosition {
  const scale = (framing === 'fill' ? Math.max : Math.min)(width / aspect, height)
  return { x: width - scale * aspect, y: height - scale }
}

export function panPosition(start: FramePosition, travel: FramePosition, dx: number, dy: number): FramePosition {
  const move = (position: number, distance: number, available: number) =>
    Math.abs(available) < 0.01 ? position : Math.round(Math.max(0, Math.min(100, position + 100 * distance / available)))
  return { x: move(start.x, dx, travel.x), y: move(start.y, dy, travel.y) }
}

/**
 * The frame position that puts a face (as a share of the picture, 0 to 1 across and
 * down) in the middle of the exported frame, as far as the crop allows. An axis with
 * nothing to move keeps its current value.
 */
export function positionOnFace(
  face: FramePosition, containerAspect: number, mediaAspect: number, framing: Framing, current: FramePosition,
): FramePosition {
  const travel = frameTravel(containerAspect, 1, mediaAspect, framing)
  const place = (at: number, container: number, move: number, now: number) => {
    if (Math.abs(move) < 0.001) return now
    const media = container - move
    return Math.round(Math.max(0, Math.min(100, 100 * (container / 2 - at * media) / move)))
  }
  return { x: place(face.x, containerAspect, travel.x, current.x), y: place(face.y, 1, travel.y, current.y) }
}

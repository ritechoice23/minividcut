import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'

/** The smallest window, in the units the layouts are written in, where every screen has room for its tools. */
export const ROOM = { width: 1080, height: 600 }
/** Below this, words are too small to read. The window's own smallest size keeps it from being needed. */
export const LEAST_ZOOM = .7

/** How large the app is drawn now. */
let shown = 1

/**
 * Where a file dragged over the window is, in page pixels. Windows gives screen pixels, which the page's
 * own pixel ratio already turns into page pixels, zoom included. Mac and Linux leave only the zoom to undo.
 */
export function pagePoint(at: { x: number; y: number }, windows = navigator.userAgent.includes('Windows'), ratio = devicePixelRatio, zoom = shown) {
  const scale = windows ? ratio : zoom
  return { x: at.x / scale, y: at.y / scale }
}

/** How large to draw everything in a window of this size. Never above 1, so a roomy window looks as it always has. */
export function fitZoom(width: number, height: number) {
  const zoom = Math.min(1, width / ROOM.width, height / ROOM.height)
  return Math.max(LEAST_ZOOM, Math.floor(zoom * 100) / 100)
}

/**
 * Draws the whole app smaller when the window is too small for it, as on a laptop with a small screen
 * or large display scaling. Every screen, panel and dialog then keeps its layout. It measures the
 * window itself, which zooming does not change.
 */
export function installWindowFit() {
  if (!isTauri()) return
  const window = getCurrentWindow()
  let running = false
  let again = false
  const fit = async () => {
    again = true
    if (running) return
    running = true
    try {
      while (again) {
        again = false
        const [size, scale] = await Promise.all([window.innerSize(), window.scaleFactor()])
        // A minimized window has no size.
        if (!size.width || !size.height) continue
        const zoom = fitZoom(size.width / scale, size.height / scale)
        if (zoom === shown) continue
        await getCurrentWebview().setZoom(zoom)
        shown = zoom
      }
    } catch { /* The app stays at its usual size. */ } finally { running = false }
  }
  void window.onResized(() => void fit()).catch(() => {})
  void window.onScaleChanged(() => void fit()).catch(() => {})
  void fit()
}

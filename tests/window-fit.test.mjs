import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fitZoom, LEAST_ZOOM, ROOM } from '../src/window-fit.ts'

const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8')).app.windows[0]

test('a window with room is drawn at its usual size', () => {
  assert.equal(fitZoom(ROOM.width, ROOM.height), 1)
  assert.equal(fitZoom(config.width, config.height), 1)
  assert.equal(fitZoom(3840, 2160), 1)
})

test('a small window is drawn smaller, so the layout keeps the room it needs', () => {
  // A 1366 by 768 laptop at 125% and 150%, a 1280 by 800 one at 150%, and the smallest window allowed.
  for (const [width, height] of [[1093, 574], [911, 472], [853, 493], [config.minWidth, config.minHeight]]) {
    const zoom = fitZoom(width, height)
    assert.ok(zoom < 1 && zoom >= LEAST_ZOOM, `${width}x${height}: ${zoom}`)
    assert.ok(width / zoom >= ROOM.width && height / zoom >= ROOM.height, `${width}x${height} at ${zoom}`)
  }
})

test('the window may use the zoom and opens inside the screen', () => {
  const capability = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'))
  assert.ok(capability.permissions.includes('core:webview:allow-set-webview-zoom'))
  assert.equal(config.preventOverflow, true)
})

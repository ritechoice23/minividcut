// Loads the font files an edit uses, for the preview, the stills and the export alike.

import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import type { EditDocument } from '../edit-doc.ts'
import { mediaUrl } from '../edit-url.ts'
import { fontName, withFonts, type OwnFont } from './font-names.ts'

const loading = new Map<string, Promise<boolean>>()
const current = new Map<string, FontFace>()

function load({ name, path }: OwnFont): Promise<boolean> {
  const key = `${name}\n${path}`
  let ready = loading.get(key)
  if (!ready) {
    ready = (async () => {
      // One file serves every weight, so each weight is told to use it rather than an invented bold.
      const face = new FontFace(name, `url("${mediaUrl(path).replace(/["\\\n]/g, encodeURIComponent)}")`, { weight: '100 900' })
      await face.load()
      const before = current.get(name)
      if (before) document.fonts.delete(before)
      document.fonts.add(face)
      current.set(name, face)
      return true
    })().catch(() => { loading.delete(key); return false })
    // Another file under the same name has to be loaded again when the edit goes back to it.
    for (const other of loading.keys()) if (other.startsWith(`${name}\n`)) loading.delete(other)
    loading.set(key, ready)
  }
  return ready
}
/** Waits for the fonts of an edit. Returns the names of those whose file could not be read. */
export async function loadFonts(doc: Pick<EditDocument, 'fonts'>): Promise<string[]> {
  if (!doc.fonts?.length) return []
  const done = await Promise.all(doc.fonts.map(load))
  return doc.fonts.filter((_, at) => !done[at]).map(font => font.name)
}
/** Loads them for the screen. The number changes when one is ready, so that the picture is drawn again. */
export function useEditFonts(doc: Pick<EditDocument, 'fonts'>): number {
  const [version, ready] = useState(0)
  const fonts = doc.fonts
  useEffect(() => {
    if (!fonts?.length) return
    let gone = false
    void loadFonts({ fonts }).then(() => { if (!gone) ready(count => count + 1) })
    return () => { gone = true }
  }, [fonts])
  return version
}

export const FONT_NOTE = 'Use only fonts you have the right to use in your videos.'
/** Lets the person choose a font file and keeps a copy of it. */
export async function chooseFont(keep: (path: string) => Promise<{ name: string; path: string }> = path => invoke('edit_add_font', { path })): Promise<(OwnFont & { file: string }) | undefined> {
  if (!isTauri()) throw Error('Font files can be added in the desktop app.')
  const path = await open({ title: 'Choose a font file', multiple: false, filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff2'] }] })
  if (typeof path !== 'string') return undefined
  const kept = await keep(path)
  const font = { name: fontName(kept.name), path: kept.path, file: kept.name }
  if ((await loadFonts({ fonts: [font] })).length) throw Error('That font could not be read. It may be damaged or of a kind this app cannot use.')
  return font
}
export const addFont = (doc: EditDocument, { name, path }: OwnFont): EditDocument => ({ ...doc, fonts: withFonts(doc.fonts, [{ name, path }]), updatedAt: Date.now() })

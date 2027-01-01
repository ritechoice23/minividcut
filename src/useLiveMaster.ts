// Keeps the preview at the loudness the export will have: the mix is measured a moment after each
// change, in the background, and the last measurement stays in use until the next one is there.

import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { editDuration, mediaById, type EditDocument } from './edit-doc.ts'
import { measureGain, voiceLoudness } from './edit-master-measure.ts'
import { compileMix } from './edit-render.ts'

/** What a change has to touch for the sound to be another one. */
const soundOf = (doc: EditDocument) => { try { return JSON.stringify([compileMix(doc), editDuration(doc), doc.master]) } catch { return '' } }

/** How far the finished mix is turned up, and how loud the voice of each studio sound is, by file. */
export function useLiveMaster(doc: EditDocument | null) {
  const [loud, setLoud] = useState({ id: '', gain: 0 })
  const [voices, setVoices] = useState<ReadonlyMap<string, number>>(new Map())
  const busy = useRef(false), wanted = useRef<EditDocument | null>(null), heard = useRef('')
  const [turn, again] = useState(0)
  useEffect(() => {
    wanted.current = doc?.master ? doc : null
    if (!doc?.master || !isTauri()) return
    // A long edit takes longer to mix, so it is measured less often.
    const timer = setTimeout(async () => {
      const now = wanted.current
      if (!now || busy.current) return
      const sound = soundOf(now)
      if (!sound || sound === heard.current) return
      busy.current = true
      try { const found = await measureGain(now); heard.current = sound; if (wanted.current?.id === now.id) setLoud({ id: now.id, gain: found ?? 0 }) } catch { /* the last one stays, and the next change tries again */ }
      busy.current = false
      if (wanted.current !== now) again(count => count + 1)
    }, Math.min(20_000, 1500 + editDuration(doc) * 20))
    return () => clearTimeout(timer)
  }, [doc, turn])
  const studio = doc ? [...new Set(doc.items.flatMap(item => 'media' in item && item.props?.studio ? [mediaById(doc, item.media)?.path ?? ''] : []))].filter(path => path && !voices.has(path)).join('\n') : ''
  useEffect(() => {
    if (!studio || !isTauri()) return
    let gone = false
    for (const path of studio.split('\n')) void voiceLoudness(path).then(loud => { if (!gone) setVoices(now => new Map(now).set(path, loud)) }).catch(() => {})
    return () => { gone = true }
  }, [studio])
  // What was measured for another edit says nothing about this one.
  return { gain: loud.id === doc?.id ? loud.gain : 0, voices }
}

// Design layers for the Clips editor: which layers show, and adding, changing, sharing and
// copying them on a clip, the range or every clip.
import { useEffect, useMemo, useState } from 'react'
import type { Clip } from '../clip'
import { importDesignImage } from '../design-assets'
import {
  copyDesignText, createDesignLayer, DESIGN_MAX_LAYERS, designLayersFor, type DesignImage, type DesignLayer,
} from '../design-layers'
import type { DesignEntry, ProjectLayerEntry } from '../DesignMenu'
import { useDesignImages } from '../DesignPreview'
import { clipDocument, selectSelectedClip, useClipDocument } from './document-store'
import { designTextEdit, recordEdit } from './edit-actions'
import { setClips, setDraftDesign, setReviewIndex, setSelectedDesignId, setSelectedId, setSharedDesign } from './editor-shared'
import { importLock, sourceRequest, videoElement } from './session-store'
import { setEditStatus } from './ui-store'
import { exportLock } from './export-store'
import { selectClip } from './timeline-actions'
import { useCaptionKey } from './caption-store'
import { registerClipActions } from './action-registry'

export type ClipDesignContext = {
  musicSourceRevision: number
}

export function useClipDesign(context: ClipDesignContext) {
  const { musicSourceRevision } = context
  const captionKey = useCaptionKey()
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const draftDesign = useClipDocument(state => state.draftDesign)
  const sharedDesign = useClipDocument(state => state.sharedDesign)
  const selectedDesignId = useClipDocument(state => state.selectedDesignId)
  const selectedClip = useClipDocument(selectSelectedClip)
  const video = videoElement
  const [sharedAddTarget, setSharedAddTarget] = useState<string | null>(null)
  const recordDesignTyping = (id: string) => {
    const now = performance.now()
    const prior = designTextEdit.current
    if (prior?.id !== id || now - prior.at > 800) recordEdit()
    designTextEdit.current = { id, at: now }
  }
  const localDesign = selectedClip ? selectedClip.design : draftDesign
  const activeDesign = useMemo(() => designLayersFor(sharedDesign, localDesign ?? []), [sharedDesign, localDesign])
  const designImages = useDesignImages(activeDesign)
  const selectedLayerId = activeDesign.some(layer => layer.id === selectedDesignId) ? selectedDesignId : null
  const addDesignKey = `${musicSourceRevision}:${captionKey}`
  const addSharedDesign = sharedAddTarget === addDesignKey
  const designEntries = useMemo<DesignEntry[]>(() => [
    ...(localDesign ?? []).map(layer => ({ layer, scope: 'local' as const })).reverse(),
    ...sharedDesign.map(layer => ({ layer, scope: 'shared' as const })).reverse(),
  ], [localDesign, sharedDesign])
  const projectDesignEntries = useMemo<ProjectLayerEntry[]>(() => [
    ...sharedDesign.map(layer => ({ key: `shared:${layer.id}`, layer, scope: 'shared' as const, clipId: null, label: 'All clips' })),
    ...clips.flatMap((clip, index) => (clip.design ?? []).map(layer => ({
      key: `${clip.id}:${layer.id}`, layer, scope: 'local' as const,
      clipId: clip.id, label: clip.title || `Clip ${index + 1}`,
    }))),
    ...draftDesign.map(layer => ({ key: `range:${layer.id}`, layer, scope: 'local' as const, clipId: null, label: 'Current range' })),
  ], [clips, draftDesign, sharedDesign])
  useEffect(() => {
    if (selectedDesignId && !selectedLayerId) setSelectedDesignId(null)
  }, [selectedDesignId, selectedLayerId])
  useEffect(() => { setSharedAddTarget(null) }, [addDesignKey])

  const updateDesign = (scope: DesignEntry['scope'], clipId: number | null,
    change: (items: DesignLayer[]) => DesignLayer[], typing?: string) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return false
    const state = clipDocument.getState()
    const clip = state.clips.find(item => item.id === clipId)
    if (scope === 'local' && clipId !== null && !clip) return false
    const layers = scope === 'shared' ? state.sharedDesign : clipId === null ? state.draftDesign : clip?.design ?? []
    const next = change(layers)
    if (next === layers) return false
    if (typing) recordDesignTyping(typing)
    else recordEdit()
    if (scope === 'shared') setSharedDesign(next)
    else if (clipId === null) setDraftDesign(next)
    else setClips(items => items.map(item => item.id === clipId ? { ...item, design: next } : item))
    return true
  }
  const targetDesignScope = addSharedDesign ? 'shared' : 'local'
  const appendDesign = (layers: DesignLayer[], layer: DesignLayer) => (
    layers.length < DESIGN_MAX_LAYERS ? [...layers, layer] : layers
  )
  const addDesign = (kind: 'text' | 'shape') => {
    const layer = kind === 'text' ? createDesignLayer('text') : createDesignLayer('shape')
    if (!updateDesign(targetDesignScope, selectedId, layers => {
      if (layers.length >= DESIGN_MAX_LAYERS) return layers
      const selected = layers.findIndex(item => item.id === selectedLayerId && item.kind === 'text')
      if (kind !== 'shape' || selected < 0) return appendDesign(layers, layer)
      const { x, y, anchor } = layers[selected]
      return [...layers.slice(0, selected), { ...layer, x, y, anchor }, ...layers.slice(selected)]
    })) return undefined
    setSelectedDesignId(layer.id)
    return layer.id
  }
  const changeDesign = (entry: DesignEntry, next: DesignLayer) => {
    const typing = entry.layer.kind === 'text' && next.kind === 'text' && entry.layer.text !== next.text
    updateDesign(entry.scope, selectedId, layers => layers.map(layer => layer.id === next.id ? next : layer),
      typing ? `${entry.scope}:${selectedId}:${next.id}` : undefined)
  }
  const importImageDesign = async (file: File, replacing?: DesignImage) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return
    const scope = replacing ? designEntries.find(entry => entry.layer.id === replacing.id)?.scope : targetDesignScope
    if (!scope) return
    const asset = await importDesignImage(file)
    const layer = createDesignLayer('image', asset)
    const updated = updateDesign(scope, selectedId, layers => {
      if (!replacing) return appendDesign(layers, layer)
      if (!layers.some(item => item.id === replacing.id && item.kind === 'image')) return layers
      return layers.map(item => item.id === replacing.id ? { ...item, ...asset } : item)
    })
    if (!updated) throw new Error('The original design target is unavailable. Choose an image again.')
    if (clipDocument.getState().selectedId === selectedId) setSelectedDesignId(replacing?.id ?? layer.id)
  }
  /** Moves a layer made for one clip to "All clips", so it shows on every clip and edits to it update them all. */
  const shareDesign = (entry: DesignEntry) => {
    if (entry.scope !== 'local') return
    if (sharedDesign.length >= DESIGN_MAX_LAYERS) { setEditStatus('All clips already have the most design layers allowed.'); return }
    const moved = updateDesign('local', selectedId, layers => layers.filter(layer => layer.id !== entry.layer.id))
    if (!moved) return
    setSharedDesign(layers => layers.some(layer => layer.id === entry.layer.id) ? layers : [...layers, entry.layer])
    setEditStatus('Applied to all clips.')
  }
  const copyTextDesign = (entry: DesignEntry) => {
    const layer = entry.layer
    if (layer.kind !== 'text' || exportLock.current || importLock.current) return
    const updatedClips = clips.map(clip => {
      const current = clip.design ?? []
      const next = copyDesignText(current, layer)
      return next !== current ? { ...clip, design: next } : clip
    })
    const updatedRange = copyDesignText(draftDesign, layer)
    const count = updatedClips.filter((clip, index) => clip !== clips[index]).length
    if (!count && updatedRange === draftDesign) { setEditStatus('No new text copies were needed or could fit.'); return }
    recordEdit()
    setClips(updatedClips)
    setDraftDesign(updatedRange)
    const target = count ? `${count} clip${count === 1 ? '' : 's'}` : ''
    const rangeLabel = updatedRange !== draftDesign ? 'the current range' : ''
    setEditStatus(`Copied text to ${[target, rangeLabel].filter(Boolean).join(' and ')}.`)
  }

  const jumpToDesign = ({ scope, clipId, layer }: ProjectLayerEntry) => {
    if (scope === 'shared') {
      setSelectedDesignId(layer.id)
      return
    }
    if (clipId !== null) {
      const clip = clips.find(item => item.id === clipId)
      if (!clip) return
      selectClip(clip)
    } else {
      video.current?.pause()
      setSelectedId(null)
      setReviewIndex(null)
    }
    setSelectedDesignId(layer.id)
  }
  registerClipActions({
    addDesign, changeDesign, copyTextDesign, importImageDesign, jumpToDesign, recordDesignTyping,
    setSharedAddTarget, shareDesign, updateDesign
  })
  return {
    setSharedAddTarget, recordDesignTyping, localDesign, activeDesign, designImages, selectedLayerId,
    addDesignKey, addSharedDesign, designEntries, projectDesignEntries, updateDesign, addDesign, changeDesign,
    importImageDesign, shareDesign, copyTextDesign, jumpToDesign,
  }
}

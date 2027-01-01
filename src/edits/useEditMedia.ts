import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { addMedia, addTrack, editDuration, mediaById, placeMedia, relinkMedia, setMediaPreview, setMediaTranscript, type EditDocument, type Media } from '../edit-doc.ts'
import type { FromClips } from '../EditsView'
import { fileName, MEDIA_TYPES, mediaKindOf, message } from './edits-format.ts'
import type { MediaInfo } from './edit-store.ts'
import type { TimelineSpot } from '../media-drag.ts'
import { useSearchableMedia } from '../shot-search.ts'

/** Waveforms for every sound in the edit, keyed by edit id and file path. */
export function useMediaPeaks(doc: EditDocument | null, hidden: boolean) {
  const [peaks, setPeaks] = useState<Record<string, number[]>>({})
  const peaksAsked = useRef(new Set<string>())
  useEffect(() => {
    if(hidden)return
    for (const media of doc?.media ?? []) {
      const key=doc?.id+':'+media.path
      if (media.kind === 'image' || peaksAsked.current.has(key) || !isTauri()) continue
      peaksAsked.current.add(key)
      const count = Math.min(4000, Math.max(800, Math.ceil(media.duration * (media.kind==="audio"?32:4))))
      void invoke<number[]>('audio_peaks', { path: media.path, duration: media.duration, count })
        .then(values => setPeaks(current => ({ ...current, [key]: values })))
        .catch(() => { peaksAsked.current.delete(key) })
    }
  }, [doc?.media,hidden])
  return peaks
}

/**
 * Media ids whose file is gone from disk (desktop only), so the timeline can say so and offer a relink.
 * The files that are there are made ready for search by picture.
 */
export function useMissingMedia(doc: EditDocument | null, hidden: boolean) {
  const [missing,setMissing]=useState<ReadonlySet<string>>(()=>new Set())
  useEffect(()=>{
    if(!doc||!isTauri()||hidden){setMissing(new Set());return}
    const media=doc.media.filter(m=>m.path)
    let stale=false
    invoke<string[]>('edit_missing_media',{paths:media.map(m=>m.path)}).then(gone=>{
      if(!stale)setMissing(new Set(media.filter(m=>gone.includes(m.path)).map(m=>m.id)))
    }).catch(()=>{if(!stale)setMissing(new Set())})
    return()=>{stale=true}
  },[doc?.id,doc?.media,hidden])
  useSearchableMedia(doc?.media,missing,hidden)
  return missing
}

/** The files picked in the system's file window, or none. Throws when the window cannot open. */
export async function chooseMedia(title: string): Promise<string[]> {
  if (!isTauri()) throw 'Open MiniVidCut as a desktop app to choose files.'
  const chosen = await open({ title, multiple: true, filters: [{ name: 'Videos, sounds and pictures', extensions: MEDIA_TYPES }] })
  return chosen === null ? [] : Array.isArray(chosen) ? chosen : [chosen]
}

/** Bringing files into the open edit: from disk, from Clips, a recorded take, or a relinked file. */
export function useEditMedia({ doc, docRef, previewing, commit, queueImports, setNotice, setAdding, fromClips, time, select }: {
  doc: EditDocument | null
  docRef: { readonly current: EditDocument | null }
  /** True while a director preview is open; media cannot change then. */
  previewing: () => boolean
  commit: (next: EditDocument) => void
  queueImports: (before: EditDocument | null, after: EditDocument) => void
  setNotice: Dispatch<SetStateAction<string>>
  setAdding: (adding: boolean) => void
  fromClips: FromClips | null
  time: number
  select: (id: string) => void
}) {
  /**
   * Adds files to the edit's media. While the timeline is empty, pictures and videos also go on it in
   * order; with `spot` everything goes on that track from that time, one file after another.
   * Resolves to how many files were added, or null when it said why nothing could be.
   */
  const addPaths = async (paths: string[], spot?: TimelineSpot): Promise<number | null> => {
    if (previewing()) { setNotice('Keep or discard the preview before changing media.'); return null }
    if (!docRef.current) return null
    setAdding(true)
    const initial = docRef.current
    const startTimeline = !initial.items.length
    const failures: string[] = []
    let next = docRef.current
    let added = 0, placed: string | null = null
    // Sounds have a lane of their own, so a song dropped with a video starts with it.
    const from = { audio: spot?.start ?? 0, picture: spot?.start ?? 0 }
    try {
      for (const path of paths) {
        if (!mediaKindOf(path)) { failures.push(`${fileName(path)} is not a video, sound or picture I can use.`); continue }
        try {
          const info = await invoke<MediaInfo>('probe_media', { path })
          const result = addMedia(next, { kind: info.kind, path: info.path, name: info.name, duration: info.duration, width: info.width, height: info.height })
          if (!result) { failures.push('This edit already holds as many files as it can.'); continue }
          next = result.doc
          added++
          if (spot) {
            const lane = info.kind === 'audio' ? 'audio' : 'picture'
            const landed = placeMedia(next, result.id, { track: spot.track, start: from[lane] })
            const item = landed?.doc.items.find(entry => entry.id === landed.id)
            if (!landed || !item) { failures.push(`${fileName(path)} is in Media, but there was no room for it on the timeline.`); continue }
            next = landed.doc
            from[lane] = item.start + item.length
            placed ??= landed.id
          } else if (startTimeline && info.kind !== 'audio') {
            const onTimeline = placeMedia(next, result.id, { track: next.tracks[next.tracks.length - 1].id, start: editDuration(next) })
            if (onTimeline) next = onTimeline.doc
          }
        } catch (error) { failures.push(`${fileName(path)}: ${message(error)}`) }
      }
    } finally { setAdding(false) }
    if (docRef.current !== initial) { setNotice("Edit changed during import. Please import again."); return null }
    if (next !== initial) commit(next)
    queueImports(initial, next)
    setNotice(failures.join(' '))
    if (placed) select(placed)
    return failures.length ? null : added
  }

  const relink=async(media:Media)=>{
    if(previewing()){setNotice('Keep or discard the preview before relinking media.');return}
    if(!doc||!isTauri()){setNotice('Relink local media in the desktop app.');return}
    try{
      const path=await open({title:'Locate '+media.name,multiple:false})
      if(!path)return
      const info=await invoke<MediaInfo>('probe_media',{path})
      if(doc!==docRef.current)throw Error('Edit changed during relink.')
      commit(relinkMedia(doc,media.id,info))
    }catch(error){setNotice(message(error))}
  }

  const addFiles = async () => {
    try {
      const paths = await chooseMedia('Add files to this edit')
      if (paths.length) await addPaths(paths)
    } catch (error) { setNotice(message(error)) }
  }

  /** Brings in the video open in Clips, with the words already heard there. */
  const addFromClips = async () => {
    if (previewing()) { setNotice('Keep or discard the preview before changing media.'); return }
    const current = docRef.current
    if (!current || !fromClips) return
    if (isTauri()) {
      await invoke('allow_asset', { path: fromClips.path }).catch(() => {})
      if (fromClips.previewPath && fromClips.previewPath !== fromClips.path) await invoke('allow_asset', { path: fromClips.previewPath }).catch(() => {})
    }
    const result = addMedia(current, { kind: 'video', path: fromClips.path, name: fromClips.name, duration: fromClips.duration, width: fromClips.width, height: fromClips.height })
    if (!result) { setNotice('This edit already holds as many files as it can.'); return }
    let next = result.doc
    const media = mediaById(next, result.id)
    if (media && !media.transcript.length && fromClips.transcript.length) next = setMediaTranscript(next, result.id, fromClips.transcript)
    if (fromClips.previewPath && fromClips.previewPath !== fromClips.path) next = setMediaPreview(next, result.id, fromClips.previewPath)
    if (next.items.length === 0) next = placeMedia(next, result.id, { track: next.tracks[next.tracks.length - 1].id, start: 0 })?.doc ?? next
    commit(next)
    queueImports(current, next)
  }

  /** Puts a recorded voiceover or a downloaded sound on a track of its own at the playhead. */
  const placeTake=async(path:string,credit?:string)=>{
    if(previewing()){setNotice('Keep or discard the preview before adding a voiceover.');return}
    if(!doc||docRef.current!==doc)return
    try{
      const info=await invoke<MediaInfo>('probe_media',{path})
      if(docRef.current!==doc)throw Error('The active edit changed.')
      const media=addMedia(doc,credit?{...info,credit}:info)
      if(!media)throw Error('The media bin is full.')
      const track=addTrack(media.doc)
      if(!track)throw Error('Remove a track before placing narration.')
      const placed=placeMedia(track.doc,media.id,{start:time,track:track.id})
      if(!placed)throw Error('Voiceover could not be placed.')
      commit(placed.doc)
      queueImports(doc, placed.doc)
      select(placed.id)
    }catch(error){setNotice(message(error))}
  }

  return { addPaths, relink, addFiles, addFromClips, placeTake }
}

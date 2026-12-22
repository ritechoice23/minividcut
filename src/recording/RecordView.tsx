import { useCapture } from './capabilities'
import { Phone } from './Phone'
import type { Pairing } from './client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import { Square } from 'lucide-react'
import { ContextMenu, type MenuState } from '../ContextMenu'
import { ProjectTitle } from '../ProjectTitle'
import { connectPreview, holdPreview, latest, onCloseRequest, onSession, recorder } from './client'
import { CropTool } from './CropTool'
import { Inspector, type InspectorActions } from './Inspector'
import {
  arrange, capacity, defaultFraming, emptyArrangement, exclude, expand, FULL, include, includeArea, isFull, promote, prune, reframe, reorder, rounded, swap,
  type Arrangement, type Framing, type Preset,
} from './layout'
import { menuFor, type MenuContext } from './menus'
import { Ask, type Question } from './parts'
import { Sources, type SourceActions } from './Sources'
import type { LiveActions } from './Live'
import { Stage, type StageActions } from './Stage'
import { clockLabel, DEFAULTS, health, listening as listeningOn, MAX_SAVED_LOOKS, nextLabel, previewHold, readPreferences, wouldEcho, type Preferences } from './studio'
import { Transport, type TransportActions } from './Transport'
import { StudioVoice, type VoiceSource } from './StudioVoice'
import { WindowsPicker } from './WindowsPicker'
import { onFocus, windowsMode } from './windows-client'
import { follow, includeWindows, isChosenWindow, MAX_PICTURES } from './windows'
import { isPicture, isScreen, type Input, type Look, type Output, type Rect, type Session, type Source, type Speaker, type Tile } from './types'
import './recording.css'

const PREFERENCES_KEY = 'minividcut-recording-v1'
/** Whether chosen windows follow the keyboard. On unless turned off. */
const FOLLOW_KEY = 'minividcut-recording-follow'
const reason = (error: unknown) => error instanceof Error ? error.message : String(error)

type Scenes = { landscape: Arrangement; portrait: Arrangement }

export function RecordView({ hidden, titleHost, exporting, renameSignal, onOpenInClips, onActive, onShow }: {
  hidden: boolean; titleHost: HTMLElement | null
  /** An export competes for the same encoder, so starting a take mentions it. */
  exporting: boolean
  renameSignal: number
  onOpenInClips: (path: string, marks: number[], duration: number) => void
  onActive: (active: boolean) => void
  onShow: () => void
}) {
  const capture = useCapture()!
  const [session, setSession] = useState<Session | null>(null)
  const [inputs, setInputs] = useState<Input[]>([])
  const [outputs, setOutputs] = useState<Speaker[]>([])
  const [screenSupported, setScreenSupported] = useState(true)
  const [scanning, setScanning] = useState(true)
  const [error, setError] = useState('')
  const [preferences, setPreferences] = useState(() => readPreferences(localStorage.getItem(PREFERENCES_KEY)))
  const [scenes, setScenes] = useState<Scenes>({ landscape: emptyArrangement(), portrait: emptyArrangement() })
  const [selected, setSelected] = useState<string | null>(null)
  const [arranging, setArranging] = useState(false)
  const [question, setQuestion] = useState<Question | null>(null)
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null)
  const [past, setPast] = useState<Arrangement[]>([])
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [pairingBusy, setPairingBusy] = useState(false)
  const pairingSource = session?.sources.find(source => source.kind === 'phone' && source.deviceId === pairing?.room)
  useEffect(() => {
    if (pairing && (pairingSource?.status === 'live' || !pairingSource)) setPairing(null)
    else if (pairing && hidden) {
      void runCancel(pairing.room)
      setPairing(null)
    }
    async function runCancel(room: string) {
      try { await recorder.cancelPairing(room) } catch (problem) { setError(reason(problem)) }
    }
  }, [pairing, pairingSource, hidden])
  const [pendingArea, setPendingArea] = useState<string | null>(null)
  const [cropping, setCropping] = useState<string | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [copied, setCopied] = useState<Look | null>(null)
  const [menu, setMenu] = useState<MenuState>(null)
  const [voice, setVoice] = useState<VoiceSource | null>(null)
  // Windows mode: the window list, whether the picture follows focus, and the window it is
  // staying on while an unticked one has the keyboard.
  const [choosing, setChoosing] = useState(false)
  const [choosingBusy, setChoosingBusy] = useState(false)
  const [choosingProblem, setChoosingProblem] = useState('')
  const [following, setFollowing] = useState(() => localStorage.getItem(FOLLOW_KEY) !== 'off')
  const [held, setHeld] = useState<string | null>(null)
  const focusMoved = useRef<(id: string | null) => void>(() => {})
  useEffect(() => { localStorage.setItem(FOLLOW_KEY, following ? 'on' : 'off') }, [following])
  useEffect(() => {
    const off = onFocus(id => focusMoved.current(id))
    return () => { void off.then(stop => stop()) }
  }, [])
  const frame = useRef<HTMLDivElement>(null)
  const revision = useRef(0)
  const displayExplained = useRef(false)
  const closing = useRef(false)

  // Later reports always win, whichever of an event or a reply arrives first.
  const accept = useCallback((next: Session) => setSession(current => current && current.sequence > next.sequence ? current : next), [])
  const run = useCallback(async (work: Promise<Session>) => {
    try {
      const next = await work
      accept(next)
      setError('')
      return next
    } catch (problem) {
      setError(reason(problem))
      return null
    }
  }, [accept])

  const remember = useCallback((change: Partial<Preferences>) => setPreferences(current => ({ ...current, ...change })), [])
  useEffect(() => { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences)) }, [preferences])

  const scan = useRef<Promise<void> | null>(null)
  // A scan that finds the same devices changes nothing, so the lists never flicker.
  const look = useCallback((quiet: boolean) => {
    if (scan.current) return scan.current
    if (!quiet) setScanning(true)
    const same = <T,>(before: T, after: T) => JSON.stringify(before) === JSON.stringify(after) ? before : after
    scan.current = (async () => {
      try {
        const found = await recorder.inputs()
        setInputs(before => same(before, found.inputs))
        setOutputs(before => same(before, found.outputs))
        setScreenSupported(found.screenSupported)
      } catch (problem) { if (!quiet) setError(reason(problem)) } finally { scan.current = null; setScanning(false) }
    })()
    return scan.current
  }, [])
  const refresh = useCallback(() => look(false), [look])

  // Nothing is opened here. Cameras and microphones start only when someone adds them.
  useEffect(() => {
    // Reports that arrive before the first snapshot is taken over wait for it. Showing the session
    // sooner would send a layout, and then start counting its revisions again.
    let started = false
    let early: Session | null = null
    const events = [onSession(next => { if (started) accept(next); else early = next }), onCloseRequest(() => closeRequest.current())]
    void (async () => {
      let current: Session
      try { current = await recorder.snapshot() } catch (problem) { setError(reason(problem)); return }
      revision.current = current.scene.revision
      const adopted = current.sources.some(source => isPicture(source.kind)) || current.phase !== 'setup'
      if (adopted) {
        // The window was reloaded while the session kept going, so take over what it shows.
        const tiles = current.scene.tiles
        const shown = tiles.map(tile => tile.source)
        const framing = Object.fromEntries(tiles.map(({ source, crop, zoom, panX, panY, fit, mirror }) => [source, { crop, zoom, panX, panY, fit, mirror }]))
        const restored = { ...emptyArrangement(), order: shown, framing }
        setScenes({
          landscape: { ...restored, manual: !current.output.portrait && tiles.length ? tiles : null },
          portrait: { ...restored, manual: current.output.portrait && tiles.length ? tiles : null },
        })
        setSelected(shown[0] ?? null)
      }
      started = true
      accept(current)
      if (early) accept(early)
      void connectPreview().catch(problem => setError(reason(problem)))
      void refresh()
      if (adopted) return
      const { resolution, portrait, fps, quality, container, separateTracks, name } = preferences
      await run(recorder.output({ resolution, portrait, fps, quality, container, separateTracks, name, folder: preferences.folder || current.output.folder }))
      await run(recorder.shield(capture.screenControls && preferences.shield))
      await run(recorder.master(preferences.master))
      await run(recorder.monitorLevel(preferences.monitorLevel))
    })()
    const plugged = () => void refresh()
    navigator.mediaDevices?.addEventListener('devicechange', plugged)
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', plugged)
      for (const event of events) void event.then(stop => stop())
    }
    // Runs once. Later changes are sent as they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The window is not always told when something is plugged in or pulled out, so it looks again every
  // couple of seconds while it is on screen. Devices appear and disappear without pressing anything.
  const watching = Boolean(session) && !hidden
  useEffect(() => {
    if (!watching) return
    void look(true)
    const timer = window.setInterval(() => { if (!document.hidden) void look(true) }, 2000)
    const back = () => { if (!document.hidden) void look(true) }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back) }
  }, [watching, look])

  // Cameras and microphones are released while another tab is open, unless a take is running.
  const ready = Boolean(session)
  const closeMenu = useCallback(() => setMenu(null), [])
  useEffect(() => {
    if (!ready) return
    void run(recorder.show(!hidden))
  }, [hidden, ready, run])
  useEffect(() => {
    if (hidden) {
      setArranging(false)
      setCropping(null)
      if (pendingArea) { void run(recorder.remove(pendingArea)); setPendingArea(null) }
    }
  }, [hidden, run, pendingArea])

  const phase = session?.phase ?? 'setup'
  const active = phase !== 'setup'
  useEffect(() => { onActive(active) }, [active, onActive])
  useEffect(() => {
    if (active || !closing.current) return
    closing.current = false
    // Stay open when saving went wrong, so the problem is seen. A cancelled countdown leaves nothing to save.
    // Closing was already agreed to, stream included, so it is not asked about again.
    if (!session?.problem) void (async () => { if (session?.live.on) await recorder.liveEnd().catch(() => {}); await getCurrentWindow().close() })()
    else onShow()
  }, [active, onShow, session])

  const listening = useMemo(() => listeningOn(outputs, preferences), [outputs, preferences])
  const hold = session?.monitoring ? previewHold(listening) : 0
  useEffect(() => holdPreview(hold), [hold])

  const sources = session?.sources
  const portrait = session?.output.portrait ?? preferences.portrait
  const side = portrait ? 'portrait' : 'landscape'
  const isScreenId = useCallback((id: string) => isScreen(sources?.find(source => source.id === id)?.kind ?? 'camera'), [sources])
  // A source that was removed leaves both orientations at once.
  const scene = useMemo(() => prune(scenes[side], id => Boolean(sources?.some(source => source.id === id))), [scenes, side, sources])
  const tiles = useMemo(() => arrange(scene, portrait, isScreenId), [scene, portrait, isScreenId])
  const shown = tiles.map(tile => tile.source)
  const pictures = sources?.filter(source => isPicture(source.kind)) ?? []
  const current = pictures.find(source => source.id === selected) ?? null
  const framingOf = (id: string) => scene.framing[id] ?? defaultFraming(isScreenId(id))
  const cropped = (id: string) => !isFull(framingOf(id).crop)
  const cropSource = pictures.find(source => source.id === cropping) ?? null
  const focus = cropSource?.id ?? null
  useEffect(() => {
    if (cropping && (!cropSource || cropSource.status === 'lost') && !hidden) {
      if (pendingArea && cropSource) void run(recorder.remove(pendingArea))
      setPendingArea(null)
      setCropping(null)
    }
  }, [cropping, pendingArea, cropSource, hidden, run])
  // The preview shows the whole source while its region is being chosen.
  useEffect(() => { if (ready) void run(recorder.focus(focus)) }, [focus, ready, run])

  const mark = useCallback((undo = false) => void run(recorder.mark(undo)), [run])
  const capturing = phase === 'recording' || phase === 'paused'
  useEffect(() => {
    if (hidden || cropping || !capturing) return
    const key = (event: KeyboardEvent) => {
      // Our drop-down is a button, not a <select>, so it has to be named here too or a
      // shortcut would fire while its list is open.
      const typing = (event.target as HTMLElement).closest?.('input:not([type="range"]), select, textarea, dialog, [role="combobox"]')
      if (typing || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'm') return
      event.preventDefault()
      mark()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [hidden, cropping, capturing, mark])

  /** What the recording last confirmed it is drawing. A hidden source stays "Hiding…" until it leaves this. */
  const [applied, setApplied] = useState<string[] | null>(null)
  const hiding = applied ? applied.filter(id => !shown.includes(id)) : []
  const sendScene = useMemo(() => latest(async (next: Tile[]) => {
    try {
      accept(await recorder.scene(++revision.current, next))
      // The recording now draws exactly these, so anything left out of them is gone from the picture.
      setApplied(next.map(tile => tile.source))
    } catch (problem) { setError(reason(problem)) }
  }), [accept])
  const tilesText = JSON.stringify(tiles)
  useEffect(() => { if (ready) void sendScene(JSON.parse(tilesText) as Tile[]) }, [ready, sendScene, tilesText])

  /** Applies one change to the layout and keeps the previous one for Undo. */
  const commit = (next: Arrangement, remembered = true) => {
    if (remembered) setPast(items => [...items.slice(-49), scene])
    setScenes(all => ({ ...all, [side]: next }))
  }
  const patchSource = (id: string, change: Partial<Source>) => setSession(value => value && {
    ...value, sources: value.sources.map(source => source.id === id ? { ...source, ...change } : source),
  })

  const addTo = (next: Session | null, before: Source[]) => {
    const added = next?.sources.find(source => !before.some(old => old.id === source.id))
    if (!next || !added) return null
    const look = preferences.looks[added.deviceId]
    const gain = preferences.gains[added.deviceId]
    if (look) void run(recorder.look(added.id, look))
    const cutout = preferences.cutouts[added.deviceId]
    if (cutout && (added.kind === 'camera' || added.kind === 'phone')) { patchSource(added.id, { cutout }); void run(recorder.cutout(added.id, cutout)) }
    if (gain) void run(recorder.mix(added.id, gain, false))
    const boost = preferences.boosts[added.deviceId]
    if (boost && added.kind === 'microphone') void run(recorder.boost(added.id, boost))
    if (added.kind === 'microphone' && preferences.clean.includes(added.deviceId)) void run(recorder.clean(added.id, true))
    if (added.kind === 'microphone' && preferences.cancel.includes(added.deviceId)) void run(recorder.cancel(added.id, true))
    if (added.kind === 'microphone' && preferences.unheard.includes(added.deviceId)) void run(recorder.hear(added.id, false))
    if (!isPicture(added.kind)) return added
    const screen = (id: string) => isScreen(next.sources.find(source => source.id === id)?.kind ?? 'camera')
    setPast([])
    setScenes(all => ({
      landscape: include(all.landscape, added.id, false, screen, preferences.presets.landscape),
      portrait: include(all.portrait, added.id, true, screen, preferences.presets.portrait),
    }))
    setSelected(added.id)
    return added
  }
  const before = sources ?? []
  const add = async (input: Input) => { addTo(await run(recorder.add(input.id, nextLabel(input.kind, before))), before) }
  const share = async (area = false) => {
    if (cropping) return
    setDrawer(null)
    const next = await run(recorder.pickScreen())
    if (!area) { addTo(next, before); return }
    // The native input feeds only the crop preview until Apply.
    const added = next?.sources.find(source => isScreen(source.kind) && !before.some(old => old.id === source.id))
    if (added) { setPendingArea(added.id); setCropping(added.id) }
  }
  // A chosen window that was closed leaves the layout, which closes up, instead of a blank tile.
  const closedWindows = (sources ?? []).filter(source => isChosenWindow(source) && source.status === 'lost').map(source => source.id).join(' ')
  useEffect(() => {
    if (!closedWindows) return
    const gone = closedWindows.split(' ')
    setScenes(all => ({ landscape: gone.reduce(exclude, all.landscape), portrait: gone.reduce(exclude, all.portrait) }))
  }, [closedWindows])
  /** Puts windows added in Windows mode into both layouts, in the order they were ticked. */
  const placeWindows = (next: Session, keys: string[]) => {
    const ids = keys.map(key => next.sources.find(source => source.deviceId === key && !before.some(old => old.id === source.id))?.id)
      .filter((id): id is string => Boolean(id))
    if (!ids.length) return
    const screen = (id: string) => isScreen(next.sources.find(source => source.id === id)?.kind ?? 'camera')
    setPast([])
    setScenes(all => ({ landscape: includeWindows(all.landscape, ids, false, screen), portrait: includeWindows(all.portrait, ids, true, screen) }))
    setSelected(ids[0])
  }
  const shareWindows = async (keys: string[]) => {
    setChoosingBusy(true)
    try {
      const next = await windowsMode.add(keys)
      accept(next)
      placeWindows(next, keys)
      setChoosing(false)
      setChoosingProblem('')
      setError('')
    } catch (problem) {
      setChoosingProblem(reason(problem))
      // Windows added before the one that failed are still shared, so they still get a place.
      try { const now = await recorder.snapshot(); accept(now); placeWindows(now, keys) } catch { /* The error above says enough. */ }
    } finally { setChoosingBusy(false) }
  }
  focusMoved.current = id => {
    if (!following || cropping || arranging) return
    const main = sources?.find(source => source.id === scene.order[0])
    if (id === null) { setHeld(isChosenWindow(main) ? main?.id ?? null : null); return }
    setHeld(null)
    if (!isChosenWindow(sources?.find(source => source.id === id))) return
    const next = follow(scene, id)
    // Not kept for Undo: focus moves too often to fill it.
    if (next !== scene) commit(next, false)
  }
  const remove = (id: string) => {
    setScenes(all => ({ landscape: exclude(all.landscape, id), portrait: exclude(all.portrait, id) }))
    void run(recorder.remove(id))
  }
  const pairPhone = async (replace?: string) => {
    if (pairingBusy) return
    setPairingBusy(true)
    setDrawer(null)
    try {
      const next = await recorder.pairPhone(replace)
      accept(next.session)
      if (!replace) addTo(next.session, before)
      setError('')
      setPairing(next)
    } catch (problem) { setError(reason(problem)) }
    finally { setPairingBusy(false) }
  }
  const reconnect = (id: string) => before.some(s => s.id === id && s.kind === 'phone')
    ? void pairPhone(id) : void run(recorder.reconnect(id))
  const toggle = (id: string) => {
    if (shown.includes(id)) commit(exclude(scene, id))
    else if (scene.order.includes(id) || tiles.length >= capacity(scene.preset)) commit(promote(scene, id))
    else commit(include(scene, id, portrait, isScreenId))
    setSelected(id)
  }

  const setOutput = (change: Partial<Output>) => {
    if (!session) return
    const { folder, ...rest } = change
    remember(folder ? { ...rest, folder } : rest)
    void run(recorder.output({ ...session.output, ...change }))
  }
  const chooseFolder = async () => {
    try {
      const folder = await open({ directory: true, title: 'Choose where to save recordings', defaultPath: session?.output.folder })
      if (typeof folder === 'string' && folder) setOutput({ folder })
    } catch (problem) { setError(reason(problem)) }
  }

  const choose = (preset: Preset) => {
    const apply = () => {
      commit({ ...scene, preset, manual: null })
      if (preset !== 'solo') remember({ presets: { ...preferences.presets, [side]: preset } })
    }
    if (!scene.manual) { apply(); return }
    setQuestion({
      title: 'Replace your arrangement?', body: 'You placed these pictures by hand. A layout puts them back in its own places. Undo brings yours back.',
      actions: [{ label: 'Keep mine', run: () => {} }, { label: 'Replace', primary: true, run: apply }],
    })
  }

  const canStart = !cropping && tiles.length > 0 && !(session?.encoderCheck && 'Err' in session.encoderCheck)
  const start = (continuing = false) => {
    if (!canStart) return
    const previous = continuing ? session?.saved : null
    if (continuing && !previous) return
    const begin = (silent: boolean) => void run(recorder.start(preferences.countdown, silent, preferences.minimize, previous?.path))
    setArranging(false)
    setCropping(null)
    const silent = !before.some(source => !isPicture(source.kind) && !source.muted)
    const display = before.some(source => source.kind === 'display' && shown.includes(source.id)) && !displayExplained.current
    const notes = [
      previous && 'The new footage will follow “' + previous.name + '” in a longer copy. The original file stays in place.',
      silent && 'No microphone or system audio is on, so this recording will have no sound.',
      display && !capture.globalKeys && `Use Stop & save in MiniVidCut to end the recording. ${capture.screenControls && session?.shield ? "MiniVidCut is excluded." : "The app window may appear in the recording."} Notifications will be recorded.`,
      display && capture.globalKeys && `${preferences.minimize ? 'MiniVidCut minimizes while your display is recorded.' : session?.shield ? 'MiniVidCut stays open but is left out of the recording.' : 'MiniVidCut stays open and will be visible in the recording.'} From any app, Ctrl + Shift + F9 stops and saves, and Ctrl + Shift + F10 marks a moment. Notifications that appear will be recorded.`,
      exporting && 'An export is still running. It uses the same encoder, so the recording may fall behind.',
    ].filter(Boolean)
    if (!notes.length) { begin(false); return }
    setQuestion({
      title: previous ? 'Continue recording?' : silent ? 'Record without sound?' : display ? 'Record your display?' : 'Record during an export?', body: notes.join(' '),
      actions: [{ label: 'Cancel', run: () => {} }, { label: previous ? 'Continue recording' : 'Start recording', primary: true, run: () => { displayExplained.current ||= display; begin(silent) } }],
    })
  }
  const stop = () => void run(recorder.stop())
  const closeRequest = useRef(() => {})
  closeRequest.current = () => {
    if (session?.phase === 'finalizing') { closing.current = true; return }
    if (session?.phase === 'setup' && session.live.on) {
      setQuestion({
        title: 'You are live', body: 'Closing MiniVidCut ends the stream on every destination.',
        actions: [{ label: 'Stay live', run: () => {} }, { label: 'End stream and close', primary: true, run: () => void (async () => {
          closing.current = true
          if (await run(recorder.liveEnd())) await getCurrentWindow().close()
        })() }],
      })
      return
    }
    setQuestion({
      title: 'A recording is in progress', body: `Stop and save it before closing, or keep recording.${session?.live.on ? ' Closing also ends the stream.' : ''}`,
      actions: [{ label: 'Keep recording', run: () => {} }, { label: 'Stop and save', primary: true, run: () => { closing.current = true; stop() } }],
    })
  }

  if (!session) return hidden ? null : <section className="rec-view loading" aria-busy={!error}>{error && <p role="alert">{error}</p>}</section>

  const liveActions: LiveActions = {
    // A link that is wrong is explained beside the box it was pasted into, not in the corner.
    add: link => recorder.liveAdd(link).then(next => { accept(next); return null }, problem => reason(problem)),
    remove: id => void run(recorder.liveRemove(id)),
    rename: (id, name) => void run(recorder.liveRename(id, name)),
    toggle: (id, on) => {
      const destination = session.live.destinations.find(item => item.id === id)
      // Turning off the last one that is sending ends the stream, so that is asked like End stream.
      const last = session.live.on && !on && session.live.destinations.filter(item => item.on && item.state !== 'failed').length === 1
      if (!last) { void run(recorder.liveToggle(id, on)); return }
      setQuestion({
        title: 'End the stream?', body: `${destination?.name ?? 'This'} is the only destination still on, so turning it off ends the stream.${session.phase === 'recording' || session.phase === 'paused' ? ' The recording goes on.' : ''}`,
        actions: [{ label: 'Stay live', run: () => {} }, { label: 'End stream', primary: true, run: () => void run(recorder.liveToggle(id, false)) }],
      })
    },
    quality: quality => void run(recorder.liveQuality(quality)),
    start: async () => { await run(recorder.liveStart()) },
    end: () => setQuestion({
      title: 'End the stream?', body: `Viewers on every destination see it end.${session.phase === 'recording' || session.phase === 'paused' ? ' The recording goes on.' : ''}`,
      actions: [{ label: 'Stay live', run: () => {} }, { label: 'End stream', primary: true, run: () => void run(recorder.liveEnd()) }],
    }),
  }
  const sourceActions: SourceActions = {
    add: input => void add(input), addSystem: () => void (async () => addTo(await run(recorder.add('system', 'System audio')), before))(),
    phone: () => void pairPhone(), share: () => void share(), shareArea: () => void share(true), remove, reconnect, toggle,
    shareWindows: () => { if (cropping) return; setDrawer(null); setChoosingProblem(''); setChoosing(true) },
    followFocus: before.some(isChosenWindow) ? { on: following, set: on => { setFollowing(on); if (!on) setHeld(null) } } : null,
    mix: (id, gain, muted) => {
      const deviceId = before.find(source => source.id === id)?.deviceId
      if (deviceId) remember({ gains: { ...preferences.gains, [deviceId]: gain } })
      patchSource(id, { gain, muted })
      void run(recorder.mix(id, gain, muted))
    },
    master: gain => { remember({ master: gain }); setSession(value => value && { ...value, master: gain }); void run(recorder.master(gain)) },
    // The headphones alone. The file keeps the levels the faders show.
    monitorLevel: gain => { remember({ monitorLevel: gain }); setSession(value => value && { ...value, monitorLevel: gain }); void run(recorder.monitorLevel(gain)) },
    clean: (id, on) => {
      const deviceId = before.find(source => source.id === id)?.deviceId
      if (deviceId) remember({ clean: [...preferences.clean.filter(item => item !== deviceId), ...on ? [deviceId] : []] })
      void run(recorder.clean(id, on))
    },
    cancel: (id, on) => {
      const deviceId = before.find(source => source.id === id)?.deviceId
      if (deviceId) remember({ cancel: [...preferences.cancel.filter(item => item !== deviceId), ...on ? [deviceId] : []] })
      void run(recorder.cancel(id, on))
    },
    boost: (id, boost) => {
      const deviceId = before.find(source => source.id === id)?.deviceId
      if (deviceId) remember({ boosts: Object.fromEntries(Object.entries({ ...preferences.boosts, [deviceId]: boost }).filter(([, value]) => value > 0)) })
      patchSource(id, { boost, leveling: false, levelNote: null })
      void run(recorder.boost(id, boost))
    },
    // The engine listens for a few seconds and reports the level it set. Remember what it chose.
    level: (id, on) => void run(recorder.level(id, on)),
    rename: (id, label) => void run(recorder.rename(id, label)), menu: event => openMenu(event),
    monitor: on => void run(recorder.monitor(on, listening.device)),
    listenOn: device => {
      remember({ monitorDevice: device })
      // Moves over right away. Where that would echo, it stops until another output is chosen.
      if (session.monitoring) void run(recorder.monitor(!wouldEcho(before, listeningOn(outputs, { ...preferences, monitorDevice: device })), device))
    },
    delay: milliseconds => {
      const id = listening.output?.id
      if (!id) return
      const { [id]: _, ...others } = preferences.monitorDelays
      remember({ monitorDelays: milliseconds === null ? others : { ...others, [id]: milliseconds } })
    },
    matchPreview: on => remember({ matchPreview: on }),
    hear: (ids, on) => {
      const devices = before.filter(source => ids.includes(source.id)).map(source => source.deviceId)
      remember({ unheard: [...preferences.unheard.filter(item => !devices.includes(item)), ...on ? [] : devices] })
      ids.forEach(id => void run(recorder.hear(id, on)))
    },
    refresh: () => void refresh(), select: setSelected,
  }
  const manual = (change: (tiles: Tile[]) => Tile[]) => commit({ ...scene, manual: change(tiles) })
  /** A region belongs to the source, so both orientations get it. The rest is kept for each. */
  const reframeSource = (id: string, change: Partial<Framing>) => {
    commit(reframe(scene, id, change, isScreenId(id)), 'crop' in change)
    const { crop } = change
    const other = portrait ? 'landscape' : 'portrait'
    if (crop && isScreenId(id)) setPast([])
    if (crop) setScenes(all => ({ ...all, [other]: reframe(all[other], id, { crop, zoom: 1, panX: .5, panY: .5 }, isScreenId(id)) }))
  }
  const cancelCrop = () => {
    if (pendingArea) { remove(pendingArea); setPendingArea(null) }
    setCropping(null)
  }
  const applyCrop = (id: string, crop: Rect) => {
    if (id === pendingArea) {
      setScenes(all => ({
        landscape: includeArea(all.landscape, id, false, isScreenId, crop),
        portrait: includeArea(all.portrait, id, true, isScreenId, crop),
      }))
      setPendingArea(null)
      setSelected(id)
    } else reframeSource(id, { crop, zoom: 1, panX: .5, panY: .5, ...(isScreenId(id) ? { fit: true } : {}) })
    if (isScreenId(id)) setPast([])
    setCropping(null)
  }
  const auto = (id: string) => void (async () => {
    const look = (await run(recorder.balance(id)))?.sources.find(source => source.id === id)
    if (look) remember({ looks: { ...preferences.looks, [look.deviceId]: look.look } })
  })()
  const stageActions: StageActions = {
    orient: tall => { setPast([]); setArranging(false); setOutput({ portrait: tall }) },
    choose, swap: () => commit(swap(scene)), select: setSelected, hide: toggle,
    place: (next, first) => commit({ ...scene, manual: next }, first),
    // Placing the picture belongs to the source, and each orientation keeps its own.
    pan: (id, panX, panY, first) => commit(reframe(scene, id, { panX, panY }, isScreenId(id)), first),
    crop: id => { setDrawer(null); setSelected(id); setCropping(id) }, expand: id => { setSelected(id); manual(items => expand(items, id)) },
    undo: () => {
      const last = past.at(-1)
      if (!last) return
      setPast(items => items.slice(0, -1))
      commit(last, false)
    },
    reset: () => commit({ ...scene, manual: null }),
    raise: (id, forward) => manual(items => reorder(items, id, forward)),
    round: (id, circle) => manual(items => items.map(tile => tile.source === id ? rounded(tile, circle, portrait) : tile)),
    addCamera: () => {
      const camera = inputs.find(input => input.kind === 'camera' && !before.some(source => source.deviceId === input.id))
      if (camera) void add(camera)
      else setError('No unused camera was found. Connect one, then look for devices again.')
    },
    share: () => void share(), reconnect, panel: next => setDrawer(value => value === next ? null : next),
  }
  const inspectorActions: InspectorActions = {
    saved: preferences.saved,
    saveLook: (label, look) => remember({ saved: [...preferences.saved.filter(item => item.label.toLowerCase() !== label.toLowerCase()), { id: `mine-${Date.now().toString(36)}`, label, look }].slice(-MAX_SAVED_LOOKS) }),
    deleteLook: id => remember({ saved: preferences.saved.filter(item => item.id !== id) }),
    replace: (id, device) => void run(recorder.reconnect(id, device)), pickScreen: id => void run(recorder.pickScreen(id)), reconnect, remove,
    rename: (id, label) => void run(recorder.rename(id, label)),
    look: (id, look) => {
      const deviceId = before.find(source => source.id === id)?.deviceId
      if (deviceId) remember({ looks: { ...preferences.looks, [deviceId]: look } })
      patchSource(id, { look })
      void run(recorder.look(id, look))
    },
    cutout: (id, cutout) => {
      const deviceId = before.find(source => source.id === id)?.deviceId
      if (deviceId) remember({ cutouts: { ...preferences.cutouts, [deviceId]: cutout } })
      patchSource(id, { cutout })
      void run(recorder.cutout(id, cutout))
    },
    control: (id, control, value) => {
      const source = before.find(item => item.id === id)
      if (source) patchSource(id, { controls: source.controls.map(item => item.id === control ? { ...item, auto: value === null, value: value ?? item.value } : item) })
      void run(recorder.control(id, control, value))
    },
    cursor: (id, visible) => void run(recorder.cursor(id, visible)),
    frame: (id, change) => reframeSource(id, change),
    crop: stageActions.crop, expand: stageActions.expand, auto,
    shield: on => { remember({ shield: on }); void run(recorder.shield(on)) }, minimize: minimize => remember({ minimize }),
    output: setOutput,
    recommended: () => setOutput({ resolution: DEFAULTS.resolution, fps: DEFAULTS.fps, quality: DEFAULTS.quality, container: DEFAULTS.container }),
    privacy: () => void recorder.privacy(true).catch(problem => setError(reason(problem))),
  }
  const transportActions: TransportActions = {
    studioVoice: track => {
      const saved = session.saved
      if (saved) setVoice({ path: saved.path, initialTrack: track, labels: ['Mix', ...saved.trackSources.map(([, label]) => label)] })
    },
    mark: () => mark(), start: () => start(), continueTake: () => start(true), stop, pause: paused => void run(recorder.pause(paused)), countdown: countdown => remember({ countdown }),
    chooseFolder: () => void chooseFolder(), reveal: () => void recorder.reveal().catch(problem => setError(reason(problem))),
    openInClips: () => { if (session.saved) onOpenInClips(session.saved.path, session.saved.marks, session.saved.duration) },
    dismiss: () => { if (error) setError(''); else void run(recorder.dismiss()) },
    recover: async id => { await run(recorder.recover(id)) },
    discard: id => setQuestion({
      title: 'Discard this recording?', body: 'The recovered parts are deleted for good.',
      actions: [{ label: 'Keep it', primary: true, run: () => {} }, { label: 'Discard', run: () => void run(recorder.discard(id)) }],
    }),
  }
  const { seconds } = session.progress
  const sounds = before.filter(source => !isPicture(source.kind))
  const context: MenuContext = {
    capture,
    studioVoice: transportActions.studioVoice,
    session, inputs, tiles, order: scene.order, preset: scene.manual ? null : scene.preset, portrait, arranging, canUndo: past.length > 0,
    minimize: preferences.minimize, copied, canStart,
    phone: sourceActions.phone, add: sourceActions.add, addSystem: sourceActions.addSystem, addCamera: stageActions.addCamera, share: sourceActions.share, shareArea: sourceActions.shareArea, refresh: sourceActions.refresh,
    toggle, crop: stageActions.crop, expand: stageActions.expand, frame: reframeSource, round: stageActions.round, raise: stageActions.raise,
    place: () => setArranging(value => !value), undo: stageActions.undo, reset: stageActions.reset,
    auto, look: inspectorActions.look, copy: setCopied, cursor: inspectorActions.cursor, pickScreen: inspectorActions.pickScreen,
    rename: id => { if (pictures.some(source => source.id === id)) { setSelected(id); if (window.innerWidth <= 1120) setDrawer('right') } setNaming(id) },
    reconnect, remove, mix: sourceActions.mix, clean: sourceActions.clean, cancel: sourceActions.cancel, boost: sourceActions.boost, level: sourceActions.level,
    alone: id => sounds.forEach(source => { if (source.muted !== (source.id !== id)) sourceActions.mix(source.id, source.gain, source.id !== id) }),
    muteAll: muted => sounds.forEach(source => { if (source.muted !== muted) sourceActions.mix(source.id, source.gain, muted) }),
    master: sourceActions.master, monitor: sourceActions.monitor, hear: sourceActions.hear, canMonitor: Boolean(listening.output) && !wouldEcho(before, listening), choose, swap: stageActions.swap, orient: stageActions.orient,
    fullScreen: () => void frame.current?.requestFullscreen(), start: () => start(), stop, pause: transportActions.pause, mark, folder: transportActions.chooseFolder, reveal: transportActions.reveal,
    shield: inspectorActions.shield, setMinimize: inspectorActions.minimize, recommended: inspectorActions.recommended,
  }
  const openMenu = (event: MouseEvent) => {
    const target = event.target as HTMLElement
    event.stopPropagation()
    // Text being typed keeps the normal editing menu.
    if (event.type === 'contextmenu' && target.closest('input:not([type="range"]):not([type="checkbox"]), textarea')) return
    event.preventDefault()
    if (cropping) return
    const place = target.closest<HTMLElement>('[data-menu]')?.dataset.menu ?? 'stage'
    const built = menuFor(place, cropped, context)
    const bounds = target.getBoundingClientRect()
    // The menu key and the button have no pointer position, so the menu opens beside them.
    const at = event.type === 'contextmenu' && (event.clientX || event.clientY) ? { x: event.clientX, y: event.clientY } : { x: bounds.left, y: bounds.bottom + 4 }
    if (built?.items.length) setMenu({ ...at, ...built })
  }
  const space = (id: string) => {
    const tile = tiles.find(item => item.source === id)
    return tile ? tile.rect.w * (portrait ? 9 : 16) / (tile.rect.h * (portrait ? 16 : 9)) : null
  }

  return <>
    {voice && <StudioVoice source={voice} close={() => setVoice(null)} />}
    {!hidden && choosing && <WindowsPicker room={MAX_PICTURES - pictures.length} busy={choosingBusy} problem={choosingProblem}
      share={keys => void shareWindows(keys)} close={() => setChoosing(false)} />}
    {held && following && frame.current && createPortal(<div className="rec-held" role="status">
      Staying on {before.find(source => source.id === held)?.label ?? 'the last shared window'}</div>, frame.current)}
    {!hidden && (pairing || pairingBusy) && <Phone key={pairing?.room} pairing={pairing} busy={pairingBusy}
      problem={pairingSource?.failure?.message || error} renew={() => void pairPhone(pairingSource?.id)}
      close={() => {
        if (pairing) void run(recorder.cancelPairing(pairing.room))
        setPairing(null)
      }} />}
    {titleHost && !hidden && createPortal(<ProjectTitle name={session.output.name} disabled={active} renameSignal={renameSignal}
      onRename={name => { if (name.trim()) setOutput({ name: name.trim() }) }} />, titleHost)}
    {titleHost && hidden && active && createPortal(<div className="rec-pill" role="status">
      <button type="button" onClick={onShow} title="Go to the recording">● {phase === 'finalizing' ? 'Saving…' : phase === 'paused' ? 'Paused' : 'Recording'} <span>{clockLabel(seconds)}</span></button>
      {phase !== 'finalizing' && <button type="button" onClick={stop}><Square size={12} /> Stop & save</button>}</div>, titleHost)}
    <section className={`rec-view${drawer ? ` open-${drawer}` : ''}`} hidden={hidden} aria-label="Record" onContextMenu={openMenu}>
      <Sources session={pendingArea ? { ...session, sources: session.sources.filter(item => item.id !== pendingArea) } : session} inputs={inputs} outputs={outputs} listening={listening} shown={shown} hiding={hiding} selected={selected} cropped={cropped} screenSupported={screenSupported} scanning={scanning}
        naming={naming} setNaming={setNaming} actions={sourceActions} live={liveActions} />
      <Stage session={session} portrait={portrait} preset={scene.manual ? null : scene.preset} order={scene.order} tiles={tiles} selected={selected}
        arranging={arranging} canUndo={past.length > 0} setArranging={setArranging} frame={frame} actions={stageActions}
        cropper={cropSource && <CropTool key={cropSource.id} source={cropSource} crop={framingOf(cropSource.id).crop} space={space(cropSource.id)}
          onApply={crop => applyCrop(cropSource.id, crop)} onCancel={cancelCrop} />} />
      <Inspector session={session} source={current} inputs={inputs} visible={current ? shown.includes(current.id) : false}
        framing={current ? framingOf(current.id) : defaultFraming(false)} minimize={preferences.minimize} naming={naming} setNaming={setNaming} actions={inspectorActions} />
      {drawer && <button type="button" className="rec-scrim" aria-label="Close panel" onClick={() => setDrawer(null)} />}
      <Transport session={error ? { ...session, problem: error } : session} status={health(session, shown)} countdown={preferences.countdown} canStart={canStart} actions={transportActions} />
    </section>
    {createPortal(<ContextMenu menu={menu} onClose={closeMenu} />, document.body)}
    <Ask question={question} onClose={() => setQuestion(null)} />
  </>
}

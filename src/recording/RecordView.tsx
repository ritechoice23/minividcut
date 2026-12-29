import { useCapture } from './capabilities'
import { Phone } from './Phone'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { open } from '@tauri-apps/plugin-dialog'
import { Square } from 'lucide-react'
import { ContextMenu, type MenuState } from '../ContextMenu'
import { ProjectTitle } from '../ProjectTitle'
import { recorder } from './client'
import { CropTool } from './CropTool'
import { Inspector, type InspectorActions } from './Inspector'
import { defaultFraming } from './layout'
import { reason } from './prompts'
import { tileSpace } from './scenes'
import { menuFor, type MenuContext } from './menus'
import { Ask, type Question } from './parts'
import { Sources, type SourceActions } from './Sources'
import { liveActions } from './live-actions'
import { Stage, type StageActions } from './Stage'
import { clockLabel, DEFAULTS, health, nextLabel, wouldEcho } from './studio'
import { phoneBehind } from './device-settings'
import { useCropping } from './useCropping'
import { useDevices } from './useDevices'
import { useDeviceSettings } from './useDeviceSettings'
import { usePhonePairing } from './usePhonePairing'
import { useRecorderSession, useRecorderStartup } from './useRecorderSession'
import { useRecordPreferences } from './useRecordPreferences'
import { useScenes, useSceneSync } from './useScenes'
import { cancelQuestion, useCloseGuard, useMarkShortcut, useStartTake } from './useTake'
import { useWindowsMode } from './useWindowsMode'
import { Transport, type TransportActions } from './Transport'
import { StudioVoice, type VoiceSource } from './StudioVoice'
import { WindowsPicker } from './WindowsPicker'
import { MAX_PICTURES } from './windows'
import { isPicture, isScreen, type Input, type Look, type Output, type Rect, type Session, type Source } from './types'
import './recording.css'

export function RecordView({ hidden, titleHost, exporting, renameSignal, onOpenInClips, onEdit, onActive, onShow }: {
  hidden: boolean; titleHost: HTMLElement | null
  /** An export competes for the same encoder, so starting a take mentions it. */
  exporting: boolean
  renameSignal: number
  onOpenInClips: (path: string, marks: number[], duration: number) => void
  onEdit: (path: string, marks: number[]) => Promise<void>
  onActive: (active: boolean) => void
  onShow: () => void
}) {
  const capture = useCapture()!
  const recording = useRecorderSession()
  const { session, setSession, error, setError, revision, accept, run, patchSource } = recording
  const { preferences, remember } = useRecordPreferences()
  const [question, setQuestion] = useState<Question | null>(null)
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null)
  const sources = session?.sources
  const before = sources ?? []
  const portrait = session?.output.portrait ?? preferences.portrait
  const scenes = useScenes({ sources, portrait, preferences, remember, ask: setQuestion })
  const { selected, setSelected, scene, tiles, shown, arranging, setArranging, isScreenId, framingOf, cropped, commit, toggle, reframeSource } = scenes
  const phone = usePhonePairing({ session, hidden, accept, run, setError, onStart: () => setDrawer(null), onPaired: next => addTo(next, before) })
  const [naming, setNaming] = useState<string | null>(null)
  const [copied, setCopied] = useState<Look | null>(null)
  const [menu, setMenu] = useState<MenuState>(null)
  const [voice, setVoice] = useState<VoiceSource | null>(null)
  const frame = useRef<HTMLDivElement>(null)

  // Devices are looked for again while the tab is on screen.
  const { inputs, outputs, screenSupported, scanning, refresh, listening } = useDevices({ watching: Boolean(session) && !hidden, preferences, setError })
  const settings = useDeviceSettings({ session, setSession, run, patchSource, preferences, remember, outputs, listening, onTurn: scenes.turnRegion })
  useRecorderStartup({
    recorder: recording, capture, preferences, refresh, closeRequest: () => closeRequest(),
    adopt: scenes.adopt,
  })

  // Cameras and microphones are released while another tab is open, unless a take is running.
  const ready = Boolean(session)
  const closeMenu = useCallback(() => setMenu(null), [])
  useEffect(() => {
    if (!ready) return
    void run(recorder.show(!hidden))
  }, [hidden, ready, run])

  const phase = session?.phase ?? 'setup'
  const active = phase !== 'setup'
  useEffect(() => { onActive(active) }, [active, onActive])
  const stop = () => void run(recorder.stop())
  const closeRequest = useCloseGuard({ session, active, run, stop, ask: setQuestion, onShow })

  useEffect(() => { if (ready) void recorder.monitorDelay(listening.delay).catch(() => {}) }, [ready, listening.delay])

  const pictures = sources?.filter(source => isPicture(source.kind)) ?? []
  const current = pictures.find(source => source.id === selected) ?? null
  const { cropping, setCropping, pendingArea, setPendingArea, cropSource, startArea } = useCropping({ hidden, ready, pictures, run, setArranging })
  const windows = useWindowsMode({
    sources, scene, commit, paused: Boolean(cropping) || arranging, accept, setError,
    place: (next, keys) => scenes.addWindows(next, keys, before),
  })

  const mark = useCallback((undo = false) => void run(recorder.mark(undo)), [run])
  useMarkShortcut({ hidden, cropping, capturing: phase === 'recording' || phase === 'paused', mark })

  const hiding = useSceneSync({ ready, tiles, shown, accept, setError, revision })

  const addTo = (next: Session | null, before: Source[]) => {
    // Some systems let several windows be chosen at once.
    const added = next?.sources.filter(source => !before.some(old => old.id === source.id)) ?? []
    added.forEach(settings.restore)
    for (const source of added.filter(source => isPicture(source.kind))) scenes.addPicture(next!, source.id)
    return added[0] ?? null
  }
  const add = async (input: Input) => { addTo(await run(recorder.add(input.id, nextLabel(input.kind, before))), before) }
  const share = async (area = false) => {
    if (cropping) return
    setDrawer(null)
    const next = await run(recorder.pickScreen(undefined, area))
    if (!area) { addTo(next, before); return }
    // The native input feeds only the crop preview until Apply.
    const added = next?.sources.find(source => isScreen(source.kind) && !before.some(old => old.id === source.id))
    if (added) startArea(added.id)
  }
  const remove = (id: string) => {
    scenes.drop(id)
    void run(recorder.remove(id))
  }
  const reconnect = (id: string) => { const behind = phoneBehind(before, id); void (behind ? phone.pair(behind) : run(recorder.reconnect(id))) }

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

  const canStart = !cropping && tiles.length > 0 && !(session?.encoderCheck && 'Err' in session.encoderCheck)
  const start = useStartTake({
    session, canStart, shown, capture, preferences, remember, exporting, run, ask: setQuestion,
    onStart: () => { setArranging(false); setCropping(null) },
  })

  if (!session) return hidden ? null : <section className="rec-view loading" aria-busy={!error}>{error && <p role="alert">{error}</p>}</section>

  const live = liveActions({ session, accept, run, ask: setQuestion })
  const sourceActions: SourceActions = {
    add: input => void add(input), addSystem: () => void (async () => addTo(await run(recorder.add('system', 'System audio')), before))(),
    phone: () => void phone.pair(), share: () => void share(), shareArea: () => void share(true), remove, reconnect, toggle,
    shareWindows: () => { if (cropping) return; setDrawer(null); windows.open() },
    followFocus: windows.followFocus,
    mix: settings.mix, master: settings.master, monitorLevel: settings.monitorLevel, clean: settings.clean, cancel: settings.cancel, boost: settings.boost,
    // The engine listens for a few seconds and reports the level it set. Remember what it chose.
    level: (id, on) => void run(recorder.level(id, on)),
    rename: (id, label) => void run(recorder.rename(id, label)), menu: event => openMenu(event),
    monitor: on => void run(recorder.monitor(on, listening.device)),
    listenOn: settings.listenOn, delay: settings.delay, hear: settings.hear,
    refresh: () => void refresh(), select: setSelected,
  }
  const cancelCrop = () => {
    if (pendingArea) { remove(pendingArea); setPendingArea(null) }
    setCropping(null)
  }
  const applyCrop = (id: string, crop: Rect) => {
    if (id === pendingArea) {
      scenes.addArea(id, crop)
      setPendingArea(null)
    } else reframeSource(id, { crop, zoom: 1, panX: .5, panY: .5, ...(isScreenId(id) ? { fit: true } : {}) })
    if (isScreenId(id)) scenes.forgetUndo()
    setCropping(null)
  }
  const { auto } = settings
  const stageActions: StageActions = {
    ...scenes.actions,
    orient: tall => { scenes.forgetUndo(); setArranging(false); setOutput({ portrait: tall }) },
    crop: id => { setDrawer(null); setSelected(id); setCropping(id) },
    addCamera: () => {
      const camera = inputs.find(input => input.kind === 'camera' && !before.some(source => source.deviceId === input.id))
      if (camera) void add(camera)
      else setError('No unused camera was found. Connect one, then look for devices again.')
    },
    share: () => void share(), reconnect, panel: next => setDrawer(value => value === next ? null : next),
  }
  const inspectorActions: InspectorActions = {
    saved: preferences.saved,
    saveLook: settings.saveLook, deleteLook: settings.deleteLook,
    replace: (id, device) => void run(recorder.reconnect(id, device)), pickScreen: id => void run(recorder.pickScreen(id)), reconnect, remove,
    rename: (id, label) => void run(recorder.rename(id, label)),
    look: settings.look, cutout: settings.cutout, turn: settings.turn, control: settings.control,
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
    mark: () => mark(), start: () => start(), continueTake: () => start(true), stop, cancel: () => setQuestion(cancelQuestion(() => void run(recorder.cancelTake()))), pause: paused => void run(recorder.pause(paused)), countdown: countdown => remember({ countdown }),
    chooseFolder: () => void chooseFolder(), reveal: () => void recorder.reveal().catch(problem => setError(reason(problem))),
    openInClips: () => { if (session.saved) onOpenInClips(session.saved.path, session.saved.marks, session.saved.duration) }, edit: async () => { if (session.saved) await onEdit(session.saved.path, session.saved.marks).catch(problem => setError(reason(problem))) },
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
    session, inputs, tiles, order: scene.order, preset: scene.manual ? null : scene.preset, shownAlone: scene.alone, single: scenes.single, layoutName: scenes.layoutName, portrait, arranging, canUndo: scenes.canUndo,
    minimize: preferences.minimize, copied, canStart,
    phone: sourceActions.phone, add: sourceActions.add, addSystem: sourceActions.addSystem, addCamera: stageActions.addCamera, share: sourceActions.share, shareArea: sourceActions.shareArea, refresh: sourceActions.refresh,
    toggle, crop: stageActions.crop, expand: stageActions.expand, frame: reframeSource, turn: settings.turn, round: stageActions.round, raise: stageActions.raise,
    place: () => setArranging(!arranging), undo: stageActions.undo, reset: stageActions.reset,
    auto, look: inspectorActions.look, copy: setCopied, cursor: inspectorActions.cursor, pickScreen: inspectorActions.pickScreen,
    rename: id => { if (pictures.some(source => source.id === id)) { setSelected(id); if (window.innerWidth <= 1120) setDrawer('right') } setNaming(id) },
    reconnect, remove, mix: sourceActions.mix, clean: sourceActions.clean, cancel: sourceActions.cancel, boost: sourceActions.boost, level: sourceActions.level,
    alone: id => sounds.forEach(source => { if (source.muted !== (source.id !== id)) sourceActions.mix(source.id, source.gain, source.id !== id) }),
    muteAll: muted => sounds.forEach(source => { if (source.muted !== muted) sourceActions.mix(source.id, source.gain, muted) }),
    master: sourceActions.master, monitor: sourceActions.monitor, hear: sourceActions.hear, canMonitor: Boolean(listening.output) && !wouldEcho(before, listening), choose: stageActions.choose, showAlone: stageActions.alone, layout: stageActions.layout, swap: stageActions.swap, orient: stageActions.orient,
    fullScreen: () => void frame.current?.requestFullscreen(), start: () => start(), stop, cancelTake: transportActions.cancel, pause: transportActions.pause, mark, folder: transportActions.chooseFolder, reveal: transportActions.reveal,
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
  const space = (id: string) => tileSpace(tiles, id, portrait)

  return <>
    {voice && <StudioVoice source={voice} close={() => setVoice(null)} />}
    {!hidden && windows.choosing && <WindowsPicker room={MAX_PICTURES - pictures.length} busy={windows.busy} problem={windows.problem}
      share={keys => void windows.share(keys)} close={windows.close} />}
    {windows.held && frame.current && createPortal(<div className="rec-held" role="status">
      Staying on {before.find(source => source.id === windows.held)?.label ?? 'the last shared window'}</div>, frame.current)}
    {!hidden && (phone.pairing || phone.busy) && <Phone key={phone.pairing?.room} pairing={phone.pairing} busy={phone.busy}
      problem={phone.source?.failure?.message || error} renew={() => void phone.pair(phone.source?.id)} close={phone.close} />}
    {titleHost && !hidden && createPortal(<ProjectTitle name={session.output.name} disabled={active} renameSignal={renameSignal}
      onRename={name => { if (name.trim()) setOutput({ name: name.trim() }) }} />, titleHost)}
    {titleHost && hidden && active && createPortal(<div className="rec-pill" role="status">
      <button type="button" onClick={onShow} title="Go to the recording">● {session.canceling ? 'Canceling…' : phase === 'finalizing' ? 'Saving…' : phase === 'paused' ? 'Paused' : 'Recording'} <span>{clockLabel(seconds)}</span></button>
      {phase !== 'finalizing' && <button type="button" onClick={stop}><Square size={12} /> Stop & save</button>}</div>, titleHost)}
    <section className={`rec-view${drawer ? ` open-${drawer}` : ''}`} hidden={hidden} aria-label="Record" onContextMenu={openMenu}>
      <Sources session={pendingArea ? { ...session, sources: session.sources.filter(item => item.id !== pendingArea) } : session} inputs={inputs} outputs={outputs} listening={listening} shown={shown} hiding={hiding} selected={selected} cropped={cropped} screenSupported={screenSupported} scanning={scanning}
        naming={naming} setNaming={setNaming} actions={sourceActions} live={live} />
      <Stage session={session} portrait={portrait} preset={scene.manual || scene.alone ? null : scene.preset} single={scenes.single} layoutName={scenes.layoutName} order={scene.order} tiles={tiles} selected={selected}
        arranging={arranging} canUndo={scenes.canUndo} setArranging={setArranging} frame={frame} actions={stageActions}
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

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { isVisual, type EditDocument, type Item } from '../edit-doc'
import { retryOutline } from '../edit-outline'
import { mediaById } from '../edit-doc'
import type { Props } from '../edit-properties'
import { usePresets } from '../styles/store'
import { Choice, Slider, Toggle } from '../ui/controls'
import { BANDS, CURVES, curveTable, GRADE_NUMBERS, MAX_POINTS, readGrade, type BandName, type CurveName, type Grade, type GradeNumber, type Point } from './grade'
import { ColorFile } from './ColorFile'
import { changed } from '../edit-outline.ts'
import { hurry } from './render.ts'
import { matchShots, measureLook } from './sample'
import './grade.css'

const LIGHT: [GradeNumber, string][] = [['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks'], ['rolloff', 'Soft highlights']]
const COLOR: [GradeNumber, string][] = [['temperature', 'Temperature'], ['tint', 'Tint'], ['saturation', 'Saturation'], ['vibrance', 'Vibrance'], ['darkSaturation', 'Color in the darks'], ['calm', 'Calm dark clothes']]
const DETAIL: [GradeNumber, string][] = [['clean', 'Take out grain'], ['sharpen', 'Sharpen']]
const BAND_LABEL: Record<BandName, [string, string]> = { reds: ['Reds', '#e5484d'], oranges: ['Oranges and skin', '#f28b3c'], yellows: ['Yellows', '#e8c93a'], greens: ['Greens', '#4fb35a'], aquas: ['Aquas', '#3dbdbd'], blues: ['Blues', '#4a7df0'], purples: ['Purples', '#9160e0'], pinks: ['Pinks', '#e060b0'] }
const CURVE_LABEL: Record<CurveName, string> = { curve: 'All colors', brightness: 'Brightness only', red: 'Red', green: 'Green', blue: 'Blue' }
const STRAIGHT: Point[] = [[0, 0], [1, 1]]
const round = (value: number) => Math.round(value * 1000) / 1000

/** A curve to bend: press on it for a new point, drag a point, and press Delete or double-click to take one away. */
export function CurveEditor({ points, label, onChange, onDone }: { points: readonly Point[]; label: string; onChange: (points: Point[]) => void; onDone: () => void }) {
  const box = useRef<SVGSVGElement>(null)
  const [held, hold] = useState<number>()
  const at = (event: { clientX: number; clientY: number }): Point => {
    const { left, top, width, height } = box.current!.getBoundingClientRect()
    return [round(Math.min(1, Math.max(0, (event.clientX - left) / width))), round(Math.min(1, Math.max(0, 1 - (event.clientY - top) / height)))]
  }
  const put = (index: number, [x, y]: Point) => {
    const least = index ? points[index - 1][0] + 0.01 : 0, most = index < points.length - 1 ? points[index + 1][0] - 0.01 : 1
    onChange(points.map((point, n) => n === index ? [round(Math.min(most, Math.max(least, x))), round(Math.min(1, Math.max(0, y)))] : point))
  }
  const drop = (index: number) => { if (points.length > 2) { onChange(points.filter((_, n) => n !== index)); onDone() } }
  const line = curveTable(points)
  return <svg ref={box} className="grade-curve" viewBox="0 0 100 100" preserveAspectRatio="none" role="group" aria-label={label}
    onPointerDown={event => {
      const [x, y] = at(event), near = points.findIndex(point => Math.abs(point[0] - x) < 0.05 && Math.abs(point[1] - y) < 0.08)
      event.currentTarget.setPointerCapture(event.pointerId)
      if (near >= 0) { hold(near); return }
      if (points.length >= MAX_POINTS) return
      const next = [...points.map(point => [...point] as Point), [x, y] as Point].sort((a, b) => a[0] - b[0])
      if (next.some((point, n) => n && point[0] - next[n - 1][0] < 0.01)) return
      onChange(next)
      hold(next.findIndex(point => point[0] === x))
    }}
    onDoubleClick={event => { const [x, y] = at(event), near = points.findIndex(point => Math.abs(point[0] - x) < 0.05 && Math.abs(point[1] - y) < 0.08); if (near >= 0) drop(near) }}
    onPointerMove={event => { if (held !== undefined) put(held, at(event)) }}
    onPointerUp={() => { if (held !== undefined) { hold(undefined); onDone() } }}>
    <path className="grade-grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0" />
    <path className="grade-line" d={'M' + Array.from({ length: 65 }, (_, n) => `${(n / 64 * 100).toFixed(2)} ${(100 - line[Math.round(n / 64 * 1023)] * 100).toFixed(2)}`).join('L')} />
    {points.map((point, n) => <ellipse key={n} cx={point[0] * 100} cy={100 - point[1] * 100} rx="2.4" ry="2.4" tabIndex={0} role="slider" aria-label={`Point ${n + 1}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(point[1] * 100)} aria-valuetext={`${Math.round(point[0] * 100)} becomes ${Math.round(point[1] * 100)}`}
      onBlur={onDone} onKeyDown={event => {
        const step = event.shiftKey ? 0.05 : 0.01, move = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[event.key]
        if (move) { event.preventDefault(); event.stopPropagation(); put(n, [point[0] + move[0], point[1] + move[1]]) }
        // Enter puts a new point halfway to the next one, so a curve can be made without a mouse.
        const next = points[n + 1] ?? points[n - 1]
        if (event.key === 'Enter' && points.length < MAX_POINTS && next && Math.abs(next[0] - point[0]) >= 0.02) { event.preventDefault(); event.stopPropagation(); const x = round((point[0] + next[0]) / 2); onChange([...points.map(entry => [...entry] as Point), [x, round(line[Math.round(x * 1023)])] as Point].sort((a, b) => a[0] - b[0])); onDone() }
        if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); drop(n) }
      }} />)}
  </svg>
}

const Group = ({ name, open, children }: { name: string; open?: boolean; children: ReactNode }) => <details className="grade-group" open={open}><summary>{name}</summary>{children}</details>

/** Every control of a grade. It is used for a shot and for a style. */
export function GradeFields({ grade, onChange, onDone }: { grade?: Grade; onChange: (grade: Grade | undefined, key: string) => void; onDone: () => void }) {
  const [curve, pick] = useState<CurveName>('brightness'), [band, choose] = useState<BandName>('oranges')
  const g = grade ?? {}
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const set = (patch: Partial<Grade>, key: string) => {
    const next = readGrade(Object.fromEntries(Object.entries({ ...g, ...patch }).filter(([, value]) => value !== undefined)))
    hurry(next)
    clearTimeout(settle.current)
    settle.current = setTimeout(() => { hurry(undefined); changed() }, 250)
    onChange(next, key)
  }
  const number = (name: GradeNumber, label: string) => {
    const [min, max, normal] = GRADE_NUMBERS[name], value = g[name] ?? normal, step = name === 'exposure' ? 0.05 : 1
    return <Slider key={name} label={label} shown={name === 'exposure' ? value.toFixed(2) : String(Math.round(value))} min={min} max={max} step={step} value={value} onChange={next => set({ [name]: next }, name)} onReset={() => set({ [name]: undefined }, name)} onCommit={onDone} />
  }
  const now = g.bands?.[band] ?? { h: 0, s: 0, l: 0 }
  const bands = (patch: Partial<typeof now>) => set({ bands: { ...g.bands, [band]: { ...now, ...patch } } }, 'bands' + band)
  const curves = (points: Point[] | undefined) => { const { [curve]: _old, ...rest } = g.curves ?? {}; set({ curves: points ? { ...rest, [curve]: points } : Object.keys(rest).length ? rest : undefined }, 'curve' + curve) }
  return <>
    <Group name="Light" open>{LIGHT.map(([name, label]) => number(name, label))}</Group>
    <Group name="Color" open>{COLOR.map(([name, label]) => number(name, label))}</Group>
    <Group name="Curves">
      <Choice label="Curve" value={curve} options={CURVES.map(value => ({ value, label: CURVE_LABEL[value] + (g.curves?.[value] ? ' (changed)' : '') }))} onChange={pick} />
      <CurveEditor key={curve} label={CURVE_LABEL[curve]} points={g.curves?.[curve] ?? STRAIGHT} onChange={curves} onDone={onDone} />
      <p className="edit-hint">Press on the line for a new point and drag it. Double-click a point to take it away. With the keyboard: arrows, Enter and Delete.</p>
      {g.curves?.[curve] && <button type="button" className="text-button" onClick={() => { curves(undefined); onDone() }}>Make it straight</button>}
    </Group>
    <Group name="One color at a time">
      <div className="grade-bands" role="group" aria-label="Color to change">{BANDS.map(name => <button key={name} type="button" aria-pressed={band === name} aria-label={BAND_LABEL[name][0]} title={BAND_LABEL[name][0]} style={{ background: BAND_LABEL[name][1] }} onClick={() => choose(name)} />)}</div>
      <p className="edit-hint">{BAND_LABEL[band][0]}</p>
      {([['h', 'Hue'], ['s', 'Strength'], ['l', 'Lightness']] as const).map(([key, label]) => <Slider key={key} label={label} shown={String(Math.round(now[key]))} min={-100} max={100} step={1} value={now[key]} onChange={value => bands({ [key]: value })} onReset={() => bands({ [key]: 0 })} onCommit={onDone} />)}
    </Group>
    <Group name="Color file" open={!!g.table}><ColorFile table={g.table} onChange={table => set({ table }, 'table')} onDone={onDone} /></Group>
    <Group name="Detail">{DETAIL.map(([name, label]) => number(name, label))}</Group>
    <Group name="Soft light">
      <Toggle label="Light one part, darken the rest" on={!!g.light} onChange={on => { set({ light: on ? { x: 50, y: 35, size: 80, inside: 100, outside: 60 } : undefined }, 'light'); onDone() }} />
      {g.light && ([['x', 'Sideways', 0, 100], ['y', 'Up and down', 0, 100], ['size', 'Size', 10, 200], ['inside', 'Inside', 0, 200], ['outside', 'Outside', 0, 200]] as const).map(([key, label, min, max]) =>
        <Slider key={key} label={label} shown={Math.round(g.light![key]) + '%'} min={min} max={max} step={1} value={g.light![key]} onChange={value => set({ light: { ...g.light!, [key]: value } }, 'light')} onCommit={onDone} />)}
    </Group>
    {grade && number('amount', 'Strength of all of it')}
  </>
}

/** The colors that were copied last. They can be pasted into another edit too. */
let copied: Grade | undefined
/** The colors of a shot: of the person and of the room apart when their background is a layer of its own. */
export function GradePanel({ doc, item, update, finish, apply }: {
  doc: EditDocument; item: Item; update: (props: Props, key?: string) => void; finish: () => void
  /** Puts a changed edit in place of this one, as one step. */
  apply?: (next: EditDocument, label: string) => void
}) {
  const styles = usePresets().filter(style => style.match)
  const [part, pick] = useState<'grade' | 'roomGrade'>('grade')
  const [all, every] = useState(true), [busy, work] = useState(false), [note, say] = useState('')
  const latest = useRef(doc)
  latest.current = doc
  /** Ends the measuring when this shot is no longer the one on screen, so it cannot write over what came after. */
  const looking = useRef<AbortController>(undefined)
  useEffect(() => () => looking.current?.abort(), [])
  const own = item.props?.behind?.with === 'own' || item.props?.behind?.with === 'blur'
  const which = own ? part : 'grade'
  const shots = doc.items.filter(entry => isVisual(entry) && entry.id !== item.id && !entry.props?.tuck && !entry.by?.part.startsWith('fixed:') && 'media' in item && 'media' in entry && entry.media !== item.media)
  const targets = [...styles.map(style => ({ value: 'style:' + style.name, label: style.name, detail: 'Approved look of a style' })), ...shots.filter((shot, at) => shots.findIndex(other => 'media' in other && 'media' in shot && other.media === shot.media) === at).map(shot => ({ value: 'shot:' + shot.id, label: mediaById(doc, (shot as { media: string }).media)?.name ?? 'Another shot', detail: 'As it looks in this edit' }))]
  const match = async (to: string) => {
    if (!to || busy || !apply) return
    const { signal } = looking.current = new AbortController()
    work(true); say('')
    try {
      const target = to.startsWith('style:') ? styles.find(style => 'style:' + style.name === to)!.match! : await measureLook(doc, to.slice(5), signal)
      const track = item.track, ids = all ? doc.items.filter(entry => entry.track === track && isVisual(entry)).map(entry => entry.id) : [item.id]
      const { doc: next, noFace } = await matchShots(doc, ids, target, signal)
      if (signal.aborted) return
      if (latest.current !== doc) { say('The edit changed while the faces were measured, so nothing was done. Try again.'); return }
      if (next !== doc) apply(next, 'Match colors')
      say(noFace.length ? `No face was found in ${noFace.join(', ')}, so it stays as it was.` : 'Matched. Adjust it below if you like.')
    } catch (error) {
      if (signal.aborted) return
      if ('media' in item) retryOutline(mediaById(doc, item.media)?.path ?? '')
      say(error instanceof Error ? error.message : String(error))
    } finally { if (looking.current?.signal === signal) work(false) }
  }
  return <div className="grade-panel">
    {apply && targets.length > 0 && <fieldset><legend>Match</legend>
      <Choice label="Bring the face to" value="" options={[{ value: '', label: busy ? 'Measuring faces' : 'Choose a look' }, ...targets]} disabled={busy} onChange={value => void match(value)} />
      <Toggle label="Every shot on this track" on={all} disabled={busy} onChange={every} />
      {busy && <p className="edit-hint" role="status"><LoaderCircle className="spin" size={14} aria-hidden="true" /> Measuring <button type="button" className="text-button" onClick={() => { looking.current?.abort(); work(false) }}>Stop</button></p>}
    </fieldset>}
    {note && <p className="edit-hint" role="status">{note}</p>}
    {own && <div className="grade-part" role="group" aria-label="What to color">
      {(['grade', 'roomGrade'] as const).map(name => <button key={name} type="button" className="button small outline" aria-pressed={which === name} onClick={() => pick(name)}>{name === 'grade' ? 'Person' : 'Background'}</button>)}
    </div>}
    <div className="grade-part" role="group" aria-label="Copy colors">
      <button type="button" className="button small outline" disabled={!item.props?.[which]} onClick={() => { copied = item.props![which]; say('Copied. Choose another shot and press Paste colors.') }}>Copy colors</button>
      <button type="button" className="button small outline" disabled={!copied || copied === item.props?.[which]} onClick={() => { update({ [which]: copied }, item.id + which + 'paste'); finish() }}>Paste colors</button>
    </div>
    <GradeFields key={which} grade={item.props?.[which]} onChange={(grade, key) => update({ [which]: grade }, item.id + which + key)} onDone={finish} />
    {item.props?.[which] && <button type="button" className="text-button" onClick={() => { update({ [which]: undefined }, item.id + which); finish() }}>{own ? which === 'grade' ? 'Reset the person' : 'Reset the background' : 'Reset these colors'}</button>}
  </div>
}

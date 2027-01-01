// Ready-made color files (.cube). A file is read once into a table of at most 33 steps for each color,
// which is what the picture is drawn with anyway. A grade only names its table; the colors themselves
// are kept here while the app runs, and are written once into every edit and style that uses them.

export type TableUse = {
  id: string
  name: string
  /** In percent of the way to its colors. */
  amount?: number
  /** Before the other settings, for a file that turns flat camera footage into normal colors. */
  first?: true
}
type Kept = { size: number; data: string; values: Float32Array }
type Rgb = [number, number, number]

const MOST = 33
const known = new Map<string, Kept>()
const SIGNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const WORTH = new Map([...SIGNS].map((sign, at) => [sign, at]))
/** Twelve bits for each color, as two signs. */
const pack = (values: ArrayLike<number>) => Array.from(values, value => { const n = Math.round(Math.min(1, Math.max(0, value)) * 4095); return SIGNS[n >> 6] + SIGNS[n & 63] }).join('')
function unpack(data: string): Float32Array | undefined {
  const values = new Float32Array(data.length / 2)
  for (let at = 0; at < values.length; at++) {
    const high = WORTH.get(data[at * 2]), low = WORTH.get(data[at * 2 + 1])
    if (high === undefined || low === undefined) return undefined
    values[at] = (high * 64 + low) / 4095
  }
  return values
}
/** A name made of the colors themselves, so the same file is only ever kept once. */
function nameOf(text: string) {
  let a = 0x811c9dc5, b = 0x1b873593
  for (let at = 0; at < text.length; at++) { const code = text.charCodeAt(at); a = Math.imul(a ^ code, 0x01000193); b = Math.imul(b ^ code, 0x5bd1e995) ^ (b >>> 13) }
  return [a, b].map(part => (part >>> 0).toString(16).padStart(8, '0')).join('')
}

/** A color looked up in a table, with what lies between its steps worked out. */
function within(values: ArrayLike<number>, size: number, [r, g, b]: Rgb): Rgb {
  const most = size - 1, [x, y, z] = [r, g, b].map(value => Math.min(1, Math.max(0, value)) * most)
  const [i, j, k] = [x, y, z].map(value => Math.min(most - 1, Math.floor(value))), [u, v, w] = [x - i, y - j, z - k]
  return [0, 1, 2].map(c => {
    const at = (a: number, d: number, e: number) => values[((e * size + d) * size + a) * 3 + c]
    const line = (d: number, e: number) => at(i, d, e) * (1 - u) + at(i + 1, d, e) * u
    return (line(j, k) * (1 - v) + line(j + 1, k) * v) * (1 - w) + (line(j, k + 1) * (1 - v) + line(j + 1, k + 1) * v) * w
  }) as Rgb
}

/** Reads a .cube file, with one table for all colors or one line for each. */
export function readCube(text: string, file: string): TableUse {
  let size = 0, flat = false, title = '', low: Rgb = [0, 0, 0], high: Rgb = [1, 1, 1]
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const row = raw.trim()
    if (!row || row.startsWith('#')) continue
    const parts = row.split(/\s+/), key = parts[0].toUpperCase(), numbers = parts.slice(1).map(Number)
    if (key === 'TITLE') title = row.slice(5).trim().replace(/^"|"$/g, '')
    else if (key === 'LUT_3D_SIZE' || key === 'LUT_1D_SIZE') { if (size) throw Error('This file holds two tables at once, which is not supported.'); size = numbers[0]; flat = key === 'LUT_1D_SIZE' }
    else if (key === 'DOMAIN_MIN') low = numbers.slice(0, 3) as Rgb
    else if (key === 'DOMAIN_MAX') high = numbers.slice(0, 3) as Rgb
    else if (key.endsWith('_INPUT_RANGE')) { low = [numbers[0], numbers[0], numbers[0]]; high = [numbers[1], numbers[1], numbers[1]] }
    else if (/^[-+.\d]/.test(key)) { const color = parts.map(Number); if (color.length !== 3 || color.some(value => !Number.isFinite(value))) throw Error('This color file is damaged.'); values.push(...color) }
  }
  if (!Number.isInteger(size) || size < 2 || size > (flat ? 65_536 : 129) || values.length !== (flat ? size : size ** 3) * 3 || [...low, ...high].some(value => !Number.isFinite(value)) || low.some((value, at) => high[at] - value < 1e-6)) throw Error('This is not a complete .cube color file.')
  const steps = flat ? MOST : Math.min(MOST, size)
  const made = new Float32Array(steps ** 3 * 3)
  let out = 0
  for (let b = 0; b < steps; b++) for (let g = 0; g < steps; g++) for (let r = 0; r < steps; r++) {
    const color = [r, g, b].map((value, at) => (value / (steps - 1) - low[at]) / (high[at] - low[at])) as Rgb
    const found = flat ? color.map((value, at) => { const x = Math.min(1, Math.max(0, value)) * (size - 1), i = Math.min(size - 2, Math.floor(x)); return values[i * 3 + at] + (values[i * 3 + 3 + at] - values[i * 3 + at]) * (x - i) }) as Rgb : within(values, size, color)
    made.set(found, out)
    out += 3
  }
  const data = pack(made), id = nameOf(data)
  known.set(id, { size: steps, data, values: unpack(data)! })
  const name = (title || file.replace(/^.*[\\/]/, '').replace(/\.cube$/i, '')).replace(/\s+/g, ' ').trim().slice(0, 60) || 'Color file'
  return { id, name }
}

/** What a table makes of a color; nothing when its colors are not on this computer. */
export function tableColor(use: TableUse): ((color: Rgb) => Rgb) | undefined {
  const table = known.get(use.id)
  if (!table) return undefined
  const much = (use.amount ?? 100) / 100
  return color => { const to = within(table.values, table.size, color); return [0, 1, 2].map(at => color[at] + (to[at] - color[at]) * much) as Rgb }
}
export const hasTable = (use: TableUse) => known.has(use.id)

export function readTableUse(raw: unknown): TableUse | undefined {
  const { id, name, amount, first } = (raw ?? {}) as Record<string, unknown>
  if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id) || typeof name !== 'string' || !name.trim() || name.length > 60) return undefined
  return { id, name, ...(typeof amount === 'number' && amount >= 0 && amount < 100 ? { amount } : {}), ...(first === true ? { first: true as const } : {}) }
}

export type SavedTables = Record<string, { size: number; data: string }>
type Graded = { table?: TableUse } | undefined
/** The tables some grades use, to be written beside them. */
export function tablesFor(grades: readonly Graded[]): SavedTables | undefined {
  const saved: SavedTables = {}
  for (const grade of grades) { const table = grade?.table && known.get(grade.table.id); if (table) saved[grade!.table!.id] = { size: table.size, data: table.data } }
  return Object.keys(saved).length ? saved : undefined
}
/** Takes in the tables that were saved with an edit or a style. One that was changed or cut short is left out. */
export function keepTables(raw: unknown) {
  if (!raw || typeof raw !== 'object') return
  for (const [id, entry] of Object.entries(raw).slice(0, 60)) {
    const { size, data } = (entry ?? {}) as Record<string, unknown>
    if (known.has(id) || typeof size !== 'number' || !Number.isInteger(size) || size < 2 || size > MOST || typeof data !== 'string' || data.length !== size ** 3 * 6 || nameOf(data) !== id) continue
    const values = unpack(data)
    if (values) known.set(id, { size, data, values })
  }
}

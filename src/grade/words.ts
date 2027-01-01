// A grade written as plain text, for the assistant and the command list:
// "exposure 0.3; contrast 12; curve 0,0 0.5,0.56 1,1; oranges -4 10 0; light 60 30 90 100 45"

import { BANDS, CURVES, GRADE_NUMBERS, readGrade, type Grade } from './grade.ts'

export const GRADE_HELP = `Parts with ; between them. ${Object.entries(GRADE_NUMBERS).map(([name, [least, most]]) => `${name} ${least}..${most}`).join(', ')}. Curves (${CURVES.join(', ')}) take x,y points from 0 to 1. A color (${BANDS.join(', ')}) takes hue, strength and lightness, -100..100. light takes x, y, size, inside, outside in percent. “table none” takes a color file away; use-color-file adds one. none starts afresh`

/** Changes `old` by what is written. What is set back to its normal value goes. */
export function gradeFrom(text: string, old: Grade = {}): Grade | undefined {
  let raw: Record<string, unknown> = { ...old }
  for (const part of text.split(/[;\n]/).map(entry => entry.trim()).filter(Boolean)) {
    const [name, ...rest] = part.split(/[\s:=]+/), key = Object.keys(GRADE_NUMBERS).find(entry => entry.toLowerCase() === name.toLowerCase()) ?? name.toLowerCase()
    const wrong = (why: string): never => { throw Error(`“${part}” cannot be used: ${why}`) }
    if (key === 'none') { raw = {}; continue }
    const curve = (CURVES as readonly string[]).includes(key), band = (BANDS as readonly string[]).includes(key)
    if (key === 'table' && rest[0]?.toLowerCase() !== 'none') wrong('a color file is added with use-color-file.')
    if (rest[0]?.toLowerCase() === 'none') {
      if (curve || band) { const at = curve ? 'curves' : 'bands', { [key]: _gone, ...left } = (raw[at] ?? {}) as Record<string, unknown>; raw[at] = left } else delete raw[key]
      continue
    }
    const numbers = rest.join(' ').split(/[\s,]+/).filter(Boolean).map(Number)
    if (!numbers.length || numbers.some(value => !Number.isFinite(value))) wrong('numbers were expected.')
    if (Object.hasOwn(GRADE_NUMBERS, key)) raw[key] = numbers[0]
    else if (curve) raw.curves = { ...raw.curves as object, [key]: Array.from({ length: Math.ceil(numbers.length / 2) }, (_, at) => numbers.slice(at * 2, at * 2 + 2)) }
    else if (band) raw.bands = { ...raw.bands as object, [key]: { h: numbers[0], s: numbers[1] ?? 0, l: numbers[2] ?? 0 } }
    else if (key === 'light') raw.light = { x: numbers[0], y: numbers[1], size: numbers[2], inside: numbers[3], outside: numbers[4] }
    else wrong(`there is no setting called ${name}.`)
    readGrade({ [Object.hasOwn(GRADE_NUMBERS, key) || key === 'light' ? key : curve ? 'curves' : 'bands']: raw[Object.hasOwn(GRADE_NUMBERS, key) || key === 'light' ? key : curve ? 'curves' : 'bands'] }, () => wrong('a value is out of range.'))
  }
  return readGrade(raw)
}

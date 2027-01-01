// The last step of an edit's sound: how loud the whole mix is, how even, and how much of its lows
// small speakers are given to hear. It belongs to the edit, and a style can carry it.

import type { ActionDef } from './edit-actions.ts'
import type { EditDocument } from './edit-doc.ts'

export type Master = { /** In LUFS. */ loudness: number; /** 0 to 100. */ even: number; /** 0 to 100. */ small: number; /** The style that set it. A change by hand makes it the person's own. */ by?: string }
export const MASTER: Master = { loudness: -14, even: 40, small: 40 }
export const LOUDEST = -9, QUIETEST = -30

const between = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most
export function readMaster(raw: unknown): Master | undefined {
  const { loudness, even, small, by } = (raw ?? {}) as Record<string, unknown>
  return between(loudness, QUIETEST, LOUDEST) && between(even, 0, 100) && between(small, 0, 100) ? { loudness, even, small, ...(typeof by === 'string' && by && by.length <= 60 ? { by } : {}) } : undefined
}
export function withMaster(doc: EditDocument, master: Master | undefined): EditDocument {
  const { master: _old, ...rest } = doc
  if (master) { const { by: _style, ...own } = master; return { ...rest, master: own, updatedAt: Date.now() } }
  return { ...rest, updatedAt: Date.now() }
}

export type MasterReport = Record<'loudness' | 'mono' | 'phone' | 'left' | 'right', number | null> & { peak: number }

export type DeviceCheck = { name: string; good: boolean; text: string }
/** What the measurements mean for the people who will listen. */
export function deviceChecks({ loudness, mono, phone, left, right, peak }: MasterReport, target: number): DeviceCheck[] {
  if (loudness === null) return [{ name: 'Loudness', good: false, text: 'The edit is silent.' }]
  const lost = (value: number | null) => value === null ? 99 : loudness - value
  const sides = left === null || right === null ? 99 : Math.abs(left - right)
  return [
    { name: 'Loudness', good: Math.abs(loudness - target) <= 1, text: `${loudness.toFixed(1)} LUFS` + (Math.abs(loudness - target) <= 1 ? '' : `, asked for ${target}. Its peaks leave no room, or it is too quiet to turn up.`) },
    { name: 'Peaks', good: peak <= -1, text: `${peak.toFixed(1)} dB` + (peak <= -1 ? '' : '. It can crackle once a site compresses it.') },
    { name: 'Phone speaker', good: lost(phone) <= 9, text: lost(phone) <= 9 ? 'Comes through clearly.' : 'Much of it is too low for a phone to play. Raise “Small speakers”.' },
    { name: 'One speaker', good: lost(mono) <= 4, text: lost(mono) <= 4 ? 'Nothing is lost when both sides play as one.' : 'Parts of the left and right cancel each other out.' },
    { name: 'Earphones', good: sides <= 3, text: sides <= 3 ? 'Both ears are even.' : sides > 90 ? 'One ear hears nothing.' : `One ear is ${sides.toFixed(0)} dB louder.` },
  ]
}
export const writeMaster = (report: MasterReport, target: number) =>
  'The finished sound on different devices:\n' + deviceChecks(report, target).map(check => `- ${check.name}: ${check.good ? 'good' : 'PROBLEM'}. ${check.text}`).join('\n')

export const masterAction: ActionDef = {
  id: 'set-master', label: 'Master the sound', group: 'Sound', keywords: 'mastering loudness lufs limiter phone earphones speakers finish',
  description: 'Finishes the whole mix in the export, so that it is as loud as other videos and plays well on phones, earphones and speakers. Only what you give changes.',
  params: [
    { name: 'on', type: 'flag', hint: 'false leaves the mix as it is', optional: true },
    { name: 'loudness', type: 'number', hint: 'LUFS: -14 for online video (default), -16 podcasts, -23 broadcast', optional: true, min: QUIETEST, max: LOUDEST },
    { name: 'even', type: 'number', hint: 'Brings loud and quiet together (default 40)', optional: true, min: 0, max: 100 },
    { name: 'small', type: 'number', hint: 'Lets small speakers hear the lows (default 40)', optional: true, min: 0, max: 100 },
  ],
  run: (ctx, args) => {
    const old = ctx.doc.master, given = Object.fromEntries((['loudness', 'even', 'small'] as const).filter(key => args[key] !== undefined).map(key => [key, Number(args[key])]))
    const master = String(args.on ?? true) === 'false' ? undefined : readMaster({ ...(old ?? MASTER), ...given })
    if (String(args.on ?? true) !== 'false' && !master) throw Error(`Loudness goes from ${QUIETEST} to ${LOUDEST}, the others from 0 to 100.`)
    if (JSON.stringify(master) === JSON.stringify(old)) throw Error('Nothing changed.')
    return withMaster(ctx.doc, master)
  },
}

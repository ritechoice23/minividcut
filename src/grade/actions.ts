// The editor's actions for color grading, for what stands behind a person, and for music that ends
// with the video. They are part of the one list in edit-actions.ts.

import type { ActionContext, ActionDef, Args, Param } from '../edit-actions.ts'
import { isVisual, type Item } from '../edit-doc.ts'
import { setProps } from '../edit-render.ts'
import { withEnding } from '../edit-styles.ts'
import { GRADE_HELP, gradeFrom } from './words.ts'

type Reading = {
  itemParams: readonly Param[]
  choose: (name: string, hint: string, choices: readonly string[], optional?: boolean) => Param
  num: (args: Args, name: string, fallback?: number) => number
  str: (args: Args, name: string, fallback?: string) => string
  flag: (args: Args, name: string, fallback: boolean) => boolean
  has: (args: Args, name: string) => boolean
  targetItem: (ctx: ActionContext, args: Args) => Item
}
const fail = (message: string): never => { throw Error(message) }

export const gradeActions = ({ itemParams, choose, num, str, flag, has, targetItem }: Reading): ActionDef[] => [
  {
    id: 'set-grade', label: 'Grade the colors', group: 'Picture', needs: 'visual', keywords: 'color correction curves exposure contrast temperature skin tone hue',
    description: 'Color grading of a shot. Only what you give changes. With remove-background set to own, the person and the background are graded apart.',
    params: [...itemParams, { name: 'settings', type: 'text', hint: GRADE_HELP }, choose('part', 'Which part, when they are apart', ['person', 'background'], true)],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (!isVisual(item)) return fail('That works on footage and pictures. Select one first.')
      const key = args.part === 'background' ? 'roomGrade' : 'grade'
      if (key === 'roomGrade' && !['own', 'blur'].includes(item.props?.behind?.with ?? '')) fail('The background has no colors of its own yet. Use remove-background with “own” first.')
      const grade = gradeFrom(str(args, 'settings'), item.props?.[key])
      return JSON.stringify(grade) === JSON.stringify(item.props?.[key]) ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { [key]: grade })
    },
  },
  {
    id: 'stand-behind', label: 'Put it behind the person', group: 'Picture', needs: 'item', keywords: 'depth between person and background logo wall text behind',
    description: 'Puts a picture, text or shape between a person and their background. The footage needs remove-background, with own to keep its background.',
    params: [...itemParams, { name: 'on', type: 'flag', hint: 'false puts it in front again', optional: true }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args), on = flag(args, 'on', true)
      if (item.kind === 'audio' || item.kind === 'layer' || item.props?.behind) fail('Choose a picture, a text or a shape.')
      if (on && !ctx.doc.items.some(entry => entry.id !== item.id && entry.props?.behind)) fail('Nobody is cut out yet. Use remove-background on the footage first.')
      return !!item.props?.tuck === on ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { tuck: on || undefined })
    },
  },
  {
    id: 'end-music', label: 'End with the song’s own ending', group: 'Sound', keywords: 'music outro final finish song',
    description: 'Starts music later in the song, so that the ending it was written with falls on the end of the video, or on a moment you give.',
    params: [{ name: 'at', type: 'number', hint: 'Second where the song ends; the end of the picture when left out', optional: true, min: 1 }],
    run: (ctx, args) => {
      const next = withEnding(ctx.doc, has(args, 'at') ? num(args, 'at') : undefined)
      return JSON.stringify(next.items) === JSON.stringify(ctx.doc.items) ? fail('There is no music that is long enough, or it ends there already.') : { ...next, updatedAt: Date.now() }
    },
  },
]

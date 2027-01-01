// What the assistant can do in the editor, described the way it needs it: one tool per editor
// action, built from the same list the buttons and shortcuts use, plus tools that work by words,
// by sound and on several items at once.

import { ACTIONS, type Param } from '../edit-actions.ts'
import { CURVE_PRESETS } from '../edit-ease.ts'

type Schema = { type: string; description?: string; enum?: readonly string[]; minimum?: number; maximum?: number; items?: Schema; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: false; minItems?: number; maxItems?: number }
export type ToolDef = { name: string; description: string; inputSchema: Schema }

/** No edit is longer than this, so no time may be either. */
const MAX_TIME = 86_400
const time = (description: string): Schema => ({ type: 'number', description, minimum: 0, maximum: MAX_TIME })
const text = (description: string): Schema => ({ type: 'string', description })
const count = (description: string): Schema => ({ type: 'integer', description, minimum: 0, maximum: 1_000_000 })
const ids = (description: string): Schema => ({ type: 'array', items: { type: 'string' }, description, minItems: 1, maxItems: 300 })
const object = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const REASON = text('Why, for the person')
const change = (properties: Record<string, Schema>, required: string[] = []) => object({ ...properties, reason: REASON }, [...required, 'reason'])
const tool = (name: string, description: string, inputSchema: Schema): ToolDef => ({ name, description, inputSchema })

const span: Record<string, Schema> = {
  from: count('Number of the first word'), to: count('Number of the last word'),
  first: text('The first word itself, as a check'), last: text('The last word itself, as a check'),
}
const SPAN = ['from', 'to', 'first', 'last']

/** Tools that only look. They never change the edit. */
export const READ_TOOLS: readonly ToolDef[] = [
  tool('read-edit', 'The timeline as it is now: tracks, items with ids, media, markers. Give a range to see part of a long one.', object({ from: time('From this second'), to: time('To this second') })),
  tool('read-item', 'Every setting of some items, including position, keyframes, masks and effect strengths.', object({ items: ids('Item ids') }, ['items'])),
  tool('read-words', 'What is said in the edit as it plays now, with numbered words and longer gaps, each with what is heard in it. ♪ marks lines in a song. Numbers change after a cut, so read again before cutting again.', object({ from: time('From this second'), to: time('To this second'), track: text('Track number, when not the one with most speech') })),
  tool('read-footage', 'What is said in one file, in its own time, whether or not it is on the timeline.', object({ media: text('Media id such as m2'), from: time('From this second of the file'), to: time('To this second of the file') }, ['media'])),
  tool('read-sound', 'Measured quiet stretches, songs, and which files are too noisy to tell.', object({ least: { type: 'number', description: 'Shortest stretch to list, in seconds; 0.6 when left out', minimum: 0.2, maximum: 30 } })),
  tool('find-retakes', 'Sentences that were started or said again shortly after, with word numbers. Judge each one: some repeats are meant. Songs are left out.', object({})),
  tool('find-beats', 'The beats of a music item, in seconds on the timeline.', object({ item: text('Id of the music item') }, ['item'])),
  tool('measure-colour', 'Brightness, darkest and lightest parts, warmth and colour strength of clips, measured from their footage without filters. For matching shots, measure instead of judging by eye.', object({ items: ids('Ids of video clips') }, ['items'])),
  tool('about-minividcut', 'MiniVidCut, the app you work in: its name, description, web addresses, colours and logo. For videos about it, or when asked to credit it.', object({})),
  tool('find-music', 'Searches the free library for music or sound effects. Downloads nothing; add-music does.', object({ words: text('One to three words, such as calm piano'), kind: { type: 'string', enum: ['music', 'effect'], description: 'music when left out' }, page: { type: 'integer', description: 'For more results', minimum: 1, maximum: 50 } }, ['words'])),
  tool('listen-again', 'Listens afresh to up to 30 seconds of the edit exactly as cut, and compares that with the known words. For a first or last word that may be clipped, or a phrase that looks misheard.', object({ from: time('From this second'), to: time('To this second') }, ['from', 'to'])),
  tool('measure-mix', 'Mixes the sound as an export does and says, for every spoken stretch with music under it, how loud the voice and the music are and how far apart, and whether the whole mix is too loud. For an edit with set-master it also says how the finished sound comes across on a phone, one speaker and earphones. Use it after adding music or changing volumes, because you cannot hear.', object({})),
  tool('read-screen', 'What the window shows the person right now: open panels, selection, messages, what is greyed out or blocked and why. For questions such as why something cannot be clicked or where something went.', object({})),
  tool('find-element', 'Searches the drawn graphics, buttons, backgrounds and shapes that come with the app, with the parts that can be recolored. add-element places a graphic, add-shape a shape.', object({ words: text('Such as christmas; everything when left out') })),
  tool('check-edit', 'Looks for mistakes: words cut in half, gaps in the picture, long pauses, text that is too short, too wide, off the frame or on top of captions, music over speech. Also finds black or frozen pictures, voices far apart in volume, bare cuts within a shot and shots of one length.', object({ target: time('Length asked for in seconds, if any') })),
]

export const LOOK_TOOLS: readonly ToolDef[] = [
  tool('overview', 'One sheet of small stills spread over a stretch, each with its time and, below it, how loud that part is. Shows the edit, or one file in its own time when given a media id. To find a shot by what is in it, look wide first, then closer.', object({
    media: text('Media id such as m2, to look through that file instead of the edit'), from: time('From this second'), to: time('To this second'),
    count: { type: 'integer', description: 'How many stills; 12 when left out', minimum: 2, maximum: 16 },
  })),
   tool('look-at', 'Small pictures of the finished edit at up to 8 moments, with text, captions and colour as exported. Lines mark every tenth of the frame. Says which items show at each moment, from top to bottom.', object({ times: { type: 'array', items: time('Second on the timeline'), description: 'Moments to look at', minItems: 1, maxItems: 8 } }, ['times'])),
]

const SONGS = { type: 'boolean', description: 'Also inside songs; only when asked for' }
/** Tools that do more than one editor action does. */
const EDIT_TOOLS: readonly ToolDef[] = [
  tool('cut-words', 'Takes words out by number and closes the gaps, on every track together. Pauses are trimmed and edges are put where the sound is quietest. Give all cuts of one kind in one call.',
    change({ cuts: { type: 'array', items: object(span, SPAN), description: 'Stretches of words to take out', minItems: 1, maxItems: 100 } }, ['cuts'])),
  tool('cut-fillers', 'Takes out um, uh and similar sounds everywhere, or in a range, but not in songs.', change({ from: time('From this second'), to: time('To this second'), songs: SONGS })),
  tool('cut-quiet', 'Shortens stretches where nobody speaks, by measured sound. It leaves words, noises, singing and music alone.', change({
    longer: { type: 'number', description: 'Only stretches longer than this many seconds; 0.7 when left out', minimum: 0.25, maximum: 30 },
    keep: { type: 'number', description: 'How much of each to leave; 0.25 when left out, more of a long one', minimum: 0, maximum: 5 },
    leave: { type: 'array', items: time('A second inside the pause'), description: 'Pauses to leave; their silence is meant', minItems: 1, maxItems: 100 },
    from: time('From this second'), to: time('To this second'), songs: SONGS,
  })),
  tool('open-with', 'Plays some words once more at the very start as a hook. The original stays where it is.', change(span, SPAN)),
  tool('transcribe', 'Listens to a file whose words are not known yet and writes them down, on this computer. Needed before cutting by words or showing captions. Long files take minutes; when told it is still listening, call it again.', change({ media: text('Media id such as m2') }, ['media'])),
  tool('fix-words', 'Corrects how words are written in the captions. The sound does not change.', change({ ...span, text: text('The right wording') }, [...SPAN, 'text'])),
  tool('show-words-as', 'Shows spoken words as a card in place of the caption: one to three words very large, a number, or a verse with its reference on a label. normal makes them a caption again. Use few, for what carries the message. A verse is what the speaker said, never written from memory.', change({
    ...span, as: text('word, number, scripture, title, reference (where a verse is), normal, or a kind the style of this edit brought'), reference: text('For scripture: the reference the speaker gave, if any'),
    shown: text('How a word or number is written, such as 2027'), place: { type: 'string', enum: ['top', 'middle', 'bottom'], description: 'Only if its own place covers something' },
  }, [...SPAN, 'as'])),
  tool('break-lines', 'Begins a new caption line at these words. Lines also end by themselves after six, or where the speaker pauses when the captions are set to do so.', change({
    words: { type: 'array', items: count('Number of a word that begins a line'), minItems: 1, maxItems: 200 }, join: { type: 'boolean', description: 'true to take those breaks away' },
  }, ['words'])),
  tool('add-footage', 'Puts part of a file over the timeline on a free track above, muted unless told otherwise. For cutaways and overlays.', change({
    media: text('Media id such as m2'), at: time('Second on the timeline'), from: time('Start within the file; 0 when left out'),
    length: { type: 'number', description: 'Seconds to show', minimum: 0.2, maximum: MAX_TIME }, sound: { type: 'boolean', description: 'Keep its sound' },
  }, ['media', 'at', 'length'])),
  tool('match-cutaways', 'Finds unused footage and pictures that fit what is said, by how they look when search by picture is set up and else by name, and lays them over it. Check what it chose.', change({})),
  tool('copy-look', 'Copies settings from one item to others.', change({
    from: text('Id of the item to copy'), items: ids('Ids of the items to change'),
    what: { type: 'string', enum: ['colour', 'framing', 'lettering'], description: 'colour: filter and adjustments. framing: position, size, crop. lettering: font, size, style and place of a text' },
  }, ['from', 'items', 'what'])),
  tool('match-look', 'Measures faces and grades footage so that they look as in an approved look: that of a style the person made, or of another shot. All cuts of a file get one grade. Use it after apply-style when that style has an approved look.', change({
    items: ids('Ids of the shots to change'), style: text('Name of a style with an approved look'), shot: text('Or the id of a shot that looks right'),
  }, ['items'])),
  tool('use-color-file', 'Puts a ready-made .cube color file on footage, or takes it away. The other settings of its grade stay. Only a file the person named.', change({
    items: ids('Ids of the shots to change'), file: text('Full path of the .cube file; left out to take it away'), strength: { type: 'number', minimum: 0, maximum: 100, description: 'In percent; 100 when left out' },
    first: { type: 'boolean', description: 'Before the other settings, for a file that turns flat camera footage into normal colors' }, part: { type: 'string', enum: ['person', 'background'], description: 'Which part, when they are graded apart' },
  }, ['items'])),
  tool('save-style', 'Keeps how this edit looks as a style of the person, for their next videos. Only when they ask: step-back does not take it away, they delete it under Styles.', change({ name: text('Name of the style') }, ['name'])),
  tool('arrange', 'Shows two pictures that play at the same time together, sized to fit.', change({
    layout: { type: 'string', enum: ['side-by-side', 'stacked', 'corner'], description: 'corner puts the second one small over the first' },
    first: text('Item id: left, top or full size'), second: text('Item id: right, bottom or small'),
    corner: { type: 'string', enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right'], description: 'Which corner; top-right when left out' },
  }, ['layout', 'first', 'second'])),
  tool('line-up', 'Moves a clip so that its sound matches another clip of the same moment, such as a second camera. Its own sound is muted unless told otherwise.', change({
    item: text('Id of the clip to move'), with: text('Id of the clip that stays'), sound: { type: 'boolean', description: 'Keep the sound of the moved clip' },
  }, ['item', 'with'])),
  tool('switch-camera', 'Shows the picture of one track during a stretch, by taking away the muted pictures on the tracks above it.', change({ track: text('Track number to show'), from: time('From this second'), to: time('To this second') }, ['track', 'from', 'to'])),
  tool('save-video', 'Saves the draft as a finished video of its own, next to the edit. Afterwards the timeline goes back to how it was when you began, ready for the next video from the same footage. With carry-on it only keeps a copy and you go on with the draft.', change({
    name: text('A short title a viewer would understand'), then: { type: 'string', enum: ['start-over', 'carry-on'], description: 'start-over when left out' },
  }, ['name'])),
  tool('center-speaker', 'Finds the face in video clips and moves the picture so that it sits in the middle of the frame. For wide footage in a tall video.', change({ items: ids('Ids of video clips') }, ['items'])),
  tool('balance-music', 'Measures the mix and lets the music dip further under every line it is too close to. The voices, and the music between lines, stay as they are.', change({})),
  tool('match-volume', 'Measures how loud the recordings are and turns the louder ones down to the quietest. Music without words is left alone.', change({})),
  tool('set-keyframes', 'Replaces all keyframes of one property of an item, for movement no ready move does. An empty list removes them. Prefer set-move. read-item shows what is set.', change({
    item: text('Item id'), property: text('x, y (percent of the frame from its middle), scale, rotation, opacity, soften, size, color, width, height, fill, amount, crop, brightness, maskX, maskY, maskSize or fx- and an effect'),
    keys: { type: 'array', maxItems: 200, description: 'In order of time', items: object({ at: time('Second on the timeline'), value: text('Number, or a color such as #ffcc00'), ease: { type: 'string', enum: Object.keys(CURVE_PRESETS), description: 'On the way to the next' } }, ['at', 'value']) },
  }, ['item', 'property', 'keys'])),
  tool('fade', 'Fades pictures, texts or shapes in or out, so that they blend with what is under them. For sounds use set-fade.', change({
    items: ids('Item ids'), in: { type: 'number', description: 'Seconds to fade in', minimum: 0, maximum: 10 }, out: { type: 'number', description: 'Seconds to fade out', minimum: 0, maximum: 10 },
  }, ['items'])),
  tool('add-logo', 'Shows the MiniVidCut logo. Only when the person asks for it or the video is about MiniVidCut. Shapes are always drawn over pictures, so do not put one behind it.', change({
    at: time('Second on the timeline'), length: { type: 'number', description: 'Seconds to show', minimum: 0.2, maximum: MAX_TIME }, size: { type: 'number', description: 'Percent of the shorter side; 30 when left out', minimum: 5, maximum: 100 },
    x: { type: 'number', description: 'Position, -100 to 100', minimum: -100, maximum: 100 }, y: { type: 'number', description: 'Position, -100 to 100', minimum: -100, maximum: 100 },
  }, ['at', 'length'])),
  tool('add-end-card', 'Adds a closing frame that blends in over the end: logo, name, a line and a web address on a dark background. With no title it is MiniVidCut\'s own. For anyone else give title, line, link and their logo; never put MiniVidCut on a video unasked.', change({
    title: text('Name to show'), line: text('One short line'), link: text('Address as written on screen'), logo: text('Media id of their logo picture'),
    at: time('Where it starts; over the last moment when left out'), length: { type: 'number', description: 'Seconds; 5 when left out', minimum: 1, maximum: 30 }, blend: { type: 'number', description: 'Seconds to blend in; 0.6 when left out', minimum: 0, maximum: 5 },
  })),
  tool('add-music', 'Downloads a track from find-music and lays it under the edit, repeating to the end and lower under speech. Effects play once.', change({
    track: text('Track id from find-music'), kind: { type: 'string', enum: ['music', 'effect'], description: 'music when left out' }, at: time('Where it starts; 0 when left out'),
    length: { type: 'number', description: 'Seconds; to the end when left out', minimum: 0.2, maximum: MAX_TIME }, volume: { type: 'number', description: 'In dB; -18 for music and -8 for effects when left out', minimum: -60, maximum: 12 },
  }, ['track'])),
  tool('export-video', 'Only when the person asks you to export. When you are done, their Save window opens for the finished draft; they choose where it goes.', object({})),
  tool('step-back', 'Takes back your last change, when it went too far. It never touches what the person did.', object({})),
  tool('remember', 'Keeps a short note about what the person likes, for next time. For all their videos only when they say so, such as “always do it like this”: then note exact values from this edit, such as caption style, title size and place, pace and music level.', object({
    note: text('One sentence, or a few for all videos'), where: { type: 'string', enum: ['this-video', 'all-videos'], description: 'this-video when left out' },
  }, ['note'])),
  tool('forget', 'Throws away the notes kept for this video or for all videos, when the person asks.', object({ where: { type: 'string', enum: ['this-video', 'all-videos'] } }, ['where'])),
]

/** Not offered to the assistant: it links with group, and sets all keyframes of a property at once with set-keyframes. */
export const LEFT_OUT: ReadonlySet<string> = new Set(['link', 'add-keyframe', 'remove-keyframe', 'set-curve', 'move-to-keyframes'])
const paramSchema = (param: Param): Schema => ({
  type: param.type === 'number' ? 'number' : param.type === 'flag' ? 'boolean' : 'string',
  // The limits are given as numbers below, so the words do not repeat them.
  description: param.name === 'item' ? 'Item id, else the selected one' : param.min !== undefined && param.max !== undefined ? param.hint.replace(/,? -?\d+ to \d+(?= \(|;|$)/, '') : param.hint,
  ...(param.choices ? { enum: param.choices } : {}), ...(param.min !== undefined ? { minimum: param.min } : {}),
  ...(param.max !== undefined ? { maximum: param.max } : param.name === 'at' || param.name === 'start' || param.name === 'end' ? { maximum: MAX_TIME } : {}),
})

/** Actions on an item also take a list, so one look over thirty clips is one step. */
export const takesMany = (params: readonly Param[]) => params.some(param => param.name === 'item')

/** Lists of names that two tools share are written out in one of them. The action itself still checks the name. */
const NAMED_IN: Record<string, string> = { 'add-text.style': 'One of the styles of set-title-style', 'set-captions.font': 'One of the fonts of set-typography', 'add-element.element': 'Name from find-element' }
const slim = (action: string, param: Param): Param => NAMED_IN[`${action}.${param.name}`] ? { ...param, type: 'text', hint: NAMED_IN[`${action}.${param.name}`], choices: undefined } : param

const actionTools = (): ToolDef[] => ACTIONS.filter(action => !LEFT_OUT.has(action.id)).map(action => tool(action.id, action.description, change({
  // Every listing names items by id, so the number of a scene is only for people.
  ...Object.fromEntries(action.params.filter(param => param.name !== 'scene').map(param => [param.name, paramSchema(slim(action.id, param))])),
  ...(takesMany(action.params) ? { items: ids('Or several ids') } : {}),
}, action.params.filter(param => !param.optional).map(param => param.name))))

/** Only offered when the person allowed it. */
export const WINDOW_TOOL = tool('look-at-window', 'One picture of the MiniVidCut window as it is on their screen. Only when they ask about the window and read-screen does not explain it, such as text that overlaps or a button that is cut off.', object({}))

/** Only offered when a model for search by picture is on this computer. */
export const SHOT_TOOL = tool('find-shot', 'Finds where something can be seen in the footage and pictures, by describing it: things, places, people, actions, light. Gives files and seconds in them, for add-footage or place-media. It cannot hear, read small text, or know people by name.', object({
  what: text('What the picture shows, in a few words, such as a red car at night'), media: text('Media id such as m2, to search only that file'), count: { type: 'integer', description: 'How many shots; 8 when left out', minimum: 1, maximum: 24 },
}, ['what']))

export function toolList(pictures: boolean, window = false, shots = false): ToolDef[] {
  const own = [...READ_TOOLS, ...(shots ? [SHOT_TOOL] : []), ...(window ? [WINDOW_TOOL] : []), ...(pictures ? LOOK_TOOLS : []), ...EDIT_TOOLS]
  const names = new Set(own.map(entry => entry.name))
  return [...own, ...actionTools().filter(entry => !names.has(entry.name))]
}

/** Checks arguments against what a tool takes. Nothing is dropped, rounded or guessed. */
export function readArgs(schema: Schema, value: unknown, name = 'arguments'): unknown {
  const wrong = (why: string): never => { throw Error(`“${name}” ${why}.`) }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return wrong('must be an object')
    const given = value as Record<string, unknown>
    const known = schema.properties ?? {}
    for (const key of Object.keys(given)) if (!Object.hasOwn(known, key)) throw Error(`There is no argument “${key}”. It takes ${Object.keys(known).join(', ') || 'none'}.`)
    for (const key of schema.required ?? []) if (given[key] === undefined || given[key] === '') throw Error(`“${key}” is missing.`)
    return Object.fromEntries(Object.entries(given).filter(([, entry]) => entry !== undefined && entry !== null).map(([key, entry]) => [key, readArgs(known[key], entry, key)]))
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return wrong('must be a list')
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) return wrong(`takes ${schema.minItems ?? 0} to ${schema.maxItems} entries`)
    return value.map((entry, at) => readArgs(schema.items!, entry, `${name} ${at + 1}`))
  }
  if (schema.type === 'boolean') return typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : wrong('must be true or false')
  if (schema.type === 'number' || schema.type === 'integer') {
    const number = typeof value === 'string' && value.trim() ? Number(value) : value
    if (typeof number !== 'number' || !Number.isFinite(number) || (schema.type === 'integer' && !Number.isInteger(number))) return wrong(`must be a ${schema.type === 'integer' ? 'whole ' : ''}number`)
    if (number < (schema.minimum ?? -Infinity) || number > (schema.maximum ?? Infinity)) return wrong(`must be ${schema.minimum ?? 'any'} to ${schema.maximum ?? 'any'}`)
    return number
  }
  const said = typeof value === 'number' ? String(value) : value
  if (typeof said !== 'string') return wrong('must be text')
  if (said.length > 2000) return wrong('is too long')
  if (!schema.enum) return said
  return schema.enum.find(choice => choice.toLowerCase() === said.toLowerCase()) ?? wrong(`must be one of ${schema.enum.join(', ')}`)
}

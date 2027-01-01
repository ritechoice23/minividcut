// What goes with a finished video when it is posted: its title, description and hashtags, and the
// designs for its thumbnail. Both are kept with the edit.

import { creditLines } from './edit-credits.ts'
import { trackWords, visualsAt, type EditDocument } from './edit-doc.ts'

export type Post = { title: string; description: string; tags: string[] }
export const THUMB_PLACES = ['left', 'right', 'bottom'] as const
export type Thumb = {
  id: string
  /** The second of the edit its picture comes from. */
  at: number
  title: string
  place: (typeof THUMB_PLACES)[number]
  color: string
  accent: string
  /** Behind the picture: the frame itself, the frame blurred, or a color. */
  back: 'frame' | 'blur' | (string & {})
  /** Whether the person is cut out and set in front. */
  person: boolean
}

export const MAX_THUMBS = 3
export const MAX_THUMB_TITLE = 60
export const TITLE_LIMIT = 100
export const DESCRIPTION_LIMIT = 5000
export const TAG_LIMIT = 15
export const newThumb = (at: number): Omit<Thumb, 'id'> => ({ at, title: '', place: 'left', color: '#ffffff', accent: '#cefa72', back: 'frame', person: false })

const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

/** Hashtags from what was typed, without # signs, spaces or repeats. */
export function readTags(text: string): string[] {
  const seen = new Set<string>()
  return text.split(/[\s,#]+/).map(tag => tag.replace(/[^\p{L}\p{N}\p{M}_]/gu, '').slice(0, 60)).filter(tag => {
    const key = tag.toLowerCase()
    return tag && !seen.has(key) && !!seen.add(key)
  })
}

export function parsePost(value: unknown): Post | undefined {
  const post = value as Record<string, unknown> | null
  if (!post || typeof post !== 'object') return undefined
  const read = (entry: unknown, most: number) => typeof entry === 'string' ? entry.slice(0, most) : ''
  const made = {
    title: read(post.title, 300), description: read(post.description, 8000),
    tags: Array.isArray(post.tags) ? readTags(post.tags.filter(tag => typeof tag === 'string').join(' ')).slice(0, 40) : [],
  }
  return made.title || made.description || made.tags.length ? made : undefined
}

export function parseThumbs(value: unknown): Thumb[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list: Thumb[] = []
  for (const entry of value.slice(0, MAX_THUMBS)) {
    const thumb = entry as Record<string, unknown> | null
    if (!thumb || typeof thumb.id !== 'string' || !/^p\d{1,3}$/.test(thumb.id) || list.some(other => other.id === thumb.id)) continue
    if (typeof thumb.at !== 'number' || !Number.isFinite(thumb.at) || thumb.at < 0) continue
    list.push({
      id: thumb.id, at: thumb.at, title: typeof thumb.title === 'string' ? thumb.title.slice(0, MAX_THUMB_TITLE) : '',
      place: THUMB_PLACES.find(place => place === thumb.place) ?? 'left', color: isColor(thumb.color) ? thumb.color : '#ffffff', accent: isColor(thumb.accent) ? thumb.accent : '#cefa72',
      back: thumb.back === 'blur' || isColor(thumb.back) ? thumb.back as string : 'frame', person: thumb.person === true,
    })
  }
  return list.length ? list : undefined
}

export const setPost = (doc: EditDocument, post: Post): EditDocument => ({ ...doc, post: parsePost(post), updatedAt: Date.now() })
export const setThumbs = (doc: EditDocument, thumbs: Thumb[]): EditDocument => ({ ...doc, thumbs: thumbs.length ? thumbs : undefined, updatedAt: Date.now() })

/** Changes a thumbnail, or adds one when no id is given. */
export function putThumb(doc: EditDocument, id: string | undefined, patch: Partial<Omit<Thumb, 'id'>>, at = 0): { doc: EditDocument; id: string } {
  const list = doc.thumbs ?? []
  if (id !== undefined) {
    if (!list.some(thumb => thumb.id === id)) throw Error(`There is no thumbnail ${id}.`)
    return { doc: setThumbs(doc, list.map(thumb => thumb.id === id ? { ...thumb, ...patch } : thumb)), id }
  }
  if (list.length >= MAX_THUMBS) throw Error(`An edit keeps up to ${MAX_THUMBS} thumbnails. Change one of them, or remove one first.`)
  const next = `p${Math.max(0, ...list.map(thumb => Number(thumb.id.slice(1)))) + 1}`
  return { doc: setThumbs(doc, [...list, { ...newThumb(at), ...patch, id: next }]), id: next }
}

/** The thumbnail suggested before one is made: the picture at `time`, or else from a third into the video or the first one there is. */
export function suggestThumb(doc: EditDocument, time: number): Thumb | undefined {
  const pictures = doc.items.filter(item => item.kind === 'clip' || item.kind === 'image')
  const length = Math.max(0, ...pictures.map(item => item.start + item.length))
  const at = [...(time > 0.1 ? [time] : []), length / 3, ...pictures.map(item => item.start + item.length / 2)].find(moment => visualsAt(doc, moment).length)
  return at === undefined ? undefined : { ...newThumb(Math.round(at * 10) / 10), id: 'suggested', back: doc.format === 'portrait' ? 'blur' : 'frame' }
}

/** What is said in the edit, in order, or else the words shown in it. */
export function spokenText(doc: EditDocument): string {
  const said = doc.tracks.flatMap(track => trackWords(doc, track.id)).sort((a, b) => a.start - b.start).map(word => word.text.trim()).join(' ').trim()
  return said || doc.items.flatMap(item => item.kind === 'text' && !item.props?.sticker ? [item] : []).sort((a, b) => a.start - b.start).map(item => item.text.trim()).filter(Boolean).join('. ')
}

const TAG = /(?<![\p{L}\p{N}_/&#])#([\p{L}\p{N}\p{M}_]+)/gu
const tagsIn = (text: string) => [...text.matchAll(TAG)].map(match => match[1])
/** The hashtags kept beside the description that are not in it already. */
const extraTags = (post: Post) => {
  const there = new Set(tagsIn(post.description).map(tag => tag.toLowerCase()))
  return post.tags.filter(tag => !there.has(tag.toLowerCase())).map(tag => `#${tag}`).join(' ')
}
/** The description as the person sees it, with its hashtags at the end. */
export const descriptionText = (post: Post) => {
  const tags = extraTags(post)
  return tags ? [post.description.trim(), tags].filter(Boolean).join('\n\n') : post.description
}

/** Everything to paste under a video: the description, the credits its sounds need, and the hashtags. */
export function postText(doc: EditDocument): string {
  const credits = creditLines(doc).filter(line => !doc.post?.description.includes(line))
  return [doc.post?.description.trim(), credits.length ? `Credits\n${credits.join('\n')}` : '', doc.post ? extraTags(doc.post) : ''].filter(Boolean).join('\n\n')
}

const STOCK = [
  'in this video', 'game changer', 'game-changer', 'you won\'t believe', 'dive in', 'deep dive', 'delve', 'unlock the', 'take it to the next level', 'without further ado', 'look no further', 'ultimate guide',
  'everything you need to know', 'fast-paced world', 'smash that like', 'don\'t forget to like', 'magical journey', 'embark on', 'must-watch', 'must watch', 'elevate your', 'buckle up', 'stay tuned', 'mind-blowing',
]
export type PostProblem = { text: string; /** The video cannot be posted like this. */ stops: boolean }

/** What is wrong with a post, in words the person can act on. */
export function checkPost(doc: EditDocument): PostProblem[] {
  const post = doc.post
  if (!post) return []
  const found: PostProblem[] = []
  const say = (text: string, stops = false) => found.push({ text, stops })
  const whole = postText(doc)
  const all = `${post.title}\n${post.description}`
  const plain = all.toLowerCase().replace(/[’‘]/g, '\'')
  if (!post.title.trim()) say('There is no title yet.', true)
  if ([...post.title].length > TITLE_LIMIT) say(`The title has ${[...post.title].length} characters; the limit is ${TITLE_LIMIT}.`, true)
  else if ([...post.title].length > 70) say('The title is longer than 70 characters, so phones may cut off its end.')
  if (new TextEncoder().encode(whole).length > DESCRIPTION_LIMIT) say(`The description, with credits and hashtags, is longer than the limit of ${DESCRIPTION_LIMIT} characters.`, true)
  if (/[<>]/.test(all)) say('Take out < and >; YouTube does not accept them.', true)
  const blank = /\[[^\]\n]{2,40}\](?!\()|\{\{?[^}\n]{2,40}\}?\}|\blorem ipsum\b|\bX{2,}%|\b(?:TODO|TBD)\b|\byour (?:name|link|channel) here\b/i.exec(all)
  if (blank) say(`“${blank[0]}” looks like a gap that was left to fill in.`, true)
  const stock = STOCK.filter(phrase => plain.includes(phrase))
  if (stock.length) say(`${stock.map(phrase => `“${phrase}”`).join(', ')} could be about any video. Say what happens in this one.`)
  const tags = readTags([...tagsIn(all), ...post.tags].join(' '))
  if (tags.length > TAG_LIMIT) say(`There are ${tags.length} hashtags. YouTube ignores all of them above ${TAG_LIMIT}.`, true)
  else if (tags.length > 5) say('More than five hashtags reads like spam. Keep the ones people would search for.')
  if (post.title.length > 12 && /\p{Lu}/u.test(post.title) && post.title === post.title.toUpperCase()) say('The title is all capitals.')
  if ((all.match(/!/g) ?? []).length > 3) say('There are more than three exclamation marks.')
  return found
}

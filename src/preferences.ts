import { DEFAULT_SWITCHES, parseSwitches, type EditSwitches } from './edit-capabilities.ts'

// App-wide preferences set on the Settings page. They are defaults for new
// work, never per-project data, so they live apart from the editing draft.
export type Format = 'landscape' | 'portrait'
export type Quality = 'compact' | 'compatible' | 'lossless'
/** Pieces an exported file name is built from, always joined in this order. */
export type FileNameParts = { video: boolean; number: boolean; title: boolean }

export const QUALITY_OPTIONS: { value: Quality; title: string; detail: string; tag?: string }[] = [
  { value: 'compact', title: 'Compact', detail: 'Smallest files. Best for phones, TikTok, Reels and Shorts.', tag: 'Recommended' },
  { value: 'compatible', title: 'Compatible', detail: 'Plays anywhere, even on old TVs, PCs and editing apps. Files are bigger.' },
  { value: 'lossless', title: 'Lossless', detail: 'Perfect copy with no quality loss. Very large files, only for more editing.' },
]

/** Assistants already installed on the PC that can pick clips instead of the on-device model. */
export type AgentId = 'claude' | 'codex' | 'opencode'
export type AiProvider = 'local' | AgentId
export type AiQuality = 'fast' | 'best'
export const AGENT_IDS: readonly AgentId[] = ['claude', 'codex', 'opencode']
/** Who can watch a video published to YouTube. */
export type Privacy = 'private' | 'unlisted' | 'public'
export const PRIVACIES: readonly Privacy[] = ['private', 'unlisted', 'public']
/**
 * Where published clips go: a YouTube channel, the inbox of a TikTok account, a
 * Facebook Page, or an Instagram account. Facebook and Instagram come from one sign-in
 * but are separate places to publish.
 */
export type Destination = 'youtube' | 'tiktok' | 'facebook' | 'instagram'
export const DESTINATIONS: readonly Destination[] = ['youtube', 'tiktok', 'facebook', 'instagram']

export type Preferences = {
  defaultFormat: Format
  defaultQuality: Quality
  fileNameParts: FileNameParts
  openFolderAfterExport: boolean
  /** Brings every exported clip to the same loudness so none is much quieter than the rest. */
  levelAudio: boolean
  backgroundUpdates: boolean
  snapDefault: boolean
  /** Transcribe every video as soon as it opens, so words are ready without pressing Transcribe. */
  autoTranscribe: boolean
  /** What finds clips: the on-device model or an installed assistant. */
  aiProvider: AiProvider
  aiQuality: AiQuality
  /** Run the on-device model on the graphics card when there is one. */
  aiUseGpu: boolean
  /** Assistants the user agreed to send transcript text to. */
  aiConsent: Record<AgentId, boolean>
  /** Optional model for OpenCode, as provider/model. Empty uses its default. */
  aiModel: string
  /** Parts of the Edits workspace a build can withdraw one at a time. None of
   * them gates opening, editing or saving an edit. */
  editSwitches: EditSwitches
  /** Height in pixels of an exported edit: 720, 1080, 1440 or 2160. */
  editResolution: number
  /** Frames per second of an exported edit: 24, 30 or 60. */
  editFps: number
  /** Loudness the exported sound is levelled to, in LUFS; 0 keeps the mix as it is. */
  editLoudness: number
  /** The person's own keys for editor actions, by action id, over the defaults. */
  editKeys: Record<string, string[]>
  /** The connected YouTube channel exports are published to. Empty until one is chosen. */
  youtubeChannelId: string
  /** The accounts exports are published to, as "<destination>:<account id>", e.g. "youtube:<channel id>". Empty until chosen. */
  publishTargets: string[]
  /** Starts private so nothing goes public by accident. */
  youtubePrivacy: Privacy
  /** Whether this export publishes. Never restored from a past session: it starts off every time. */
  youtubeEnabled: boolean
  /** Keep a copy of published clips on this PC. Off means they are made only to be uploaded. */
  youtubeKeepCopy: boolean
  /** The times of day scheduled videos go public (HH:MM), one per video of a day. */
  youtubeTimes: string[]
}

export const PREFERENCES_KEY = 'minividcut.preferences'
const EDITOR_GUIDANCE_KEY = 'minividcut.editor-guidance'
const EDITOR_STEPS = ['import', 'transcribe', 'split', 'tighten', 'export'] as const
export type EditorStep = typeof EDITOR_STEPS[number]
export const RECENT_COMMAND_LIMIT = 6
export type EditorGuidance = { seenEditorHints: EditorStep[]; recentCommandIds: string[] }

export function readEditorGuidance(storage: Pick<Storage, 'getItem'>): EditorGuidance {
  try {
    const saved = JSON.parse(storage.getItem(EDITOR_GUIDANCE_KEY) ?? '{}')
    const hints: unknown[] = Array.isArray(saved?.seenEditorHints) ? saved.seenEditorHints : []
    const commands: unknown[] = Array.isArray(saved?.recentCommandIds) ? saved.recentCommandIds : []
    return {
      seenEditorHints: Array.from(new Set(hints.filter((value): value is EditorStep => EDITOR_STEPS.includes(value as EditorStep)))),
      recentCommandIds: Array.from(new Set(commands.filter((value): value is string =>
        typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value)))).slice(0, RECENT_COMMAND_LIMIT),
    }
  } catch {
    return { seenEditorHints: [], recentCommandIds: [] }
  }
}

export function writeEditorGuidance(storage: Pick<Storage, 'setItem'>, guidance: EditorGuidance) {
  try { storage.setItem(EDITOR_GUIDANCE_KEY, JSON.stringify(guidance)) } catch { /* Editing can continue without storage. */ }
}

export const DEFAULT_PREFERENCES: Preferences = {
  defaultFormat: 'portrait',
  defaultQuality: 'compact',
  fileNameParts: { video: false, number: false, title: true },
  openFolderAfterExport: false,
  levelAudio: true,
  backgroundUpdates: true,
  snapDefault: true,
  autoTranscribe: true,
  aiProvider: 'local',
  aiQuality: 'fast',
  aiUseGpu: true,
  aiConsent: { claude: false, codex: false, opencode: false },
  aiModel: '',
  editSwitches: DEFAULT_SWITCHES,
  editResolution: 1080,
  editFps: 30,
  editLoudness: 0,
  editKeys: {},
  youtubeChannelId: '',
  publishTargets: [],
  youtubePrivacy: 'private',
  youtubeEnabled: false,
  youtubeKeepCopy: true,
  youtubeTimes: ['18:00'],
}

const CHANNEL_ID = /^[A-Za-z0-9_-]{1,64}$/
const TARGET_KEY = /^(youtube|tiktok|facebook|instagram):[A-Za-z0-9_-]{1,64}$/
const MAX_TARGETS = 12

/** The chosen accounts. Settings saved before several could be chosen named one YouTube channel. */
function parseTargets(value: unknown, legacyChannel: unknown): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.filter((item): item is string => typeof item === 'string' && TARGET_KEY.test(item)))].slice(0, MAX_TARGETS)
  }
  return typeof legacyChannel === 'string' && CHANNEL_ID.test(legacyChannel) ? [`youtube:${legacyChannel}`] : []
}
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/

function parseTimes(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return [...fallback]
  const times = value.filter((time): time is string => typeof time === 'string' && TIME_OF_DAY.test(time)).slice(0, 10)
  return times.length ? times : [...fallback]
}
const FORMATS: readonly Format[] = ['landscape', 'portrait']
const QUALITIES: readonly Quality[] = ['compact', 'compatible', 'lossless']
const PROVIDERS: readonly AiProvider[] = ['local', ...AGENT_IDS]
const AI_QUALITIES: readonly AiQuality[] = ['fast', 'best']
const MODEL_NAME = /^[A-Za-z0-9._:/#@+-]{1,120}$/

const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? value as T : fallback
const flag = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback

function parseFileNameParts(saved: Record<string, unknown>): FileNameParts {
  const base = DEFAULT_PREFERENCES.fileNameParts
  const parts = saved.fileNameParts
  if (parts && typeof parts === 'object') {
    const next = {
      video: flag((parts as Record<string, unknown>).video, false),
      number: flag((parts as Record<string, unknown>).number, false),
      title: flag((parts as Record<string, unknown>).title, false),
    }
    return next.video || next.number || next.title ? next : { ...base }
  }
  // Older versions saved a single choice.
  if (saved.fileNames === 'numbered') return { video: true, number: true, title: false }
  return { ...base }
}

const KEY_NAME = /^(?:(?:ctrl|alt|shift)\+){0,3}(?:[a-z0-9`\-=\[\]\\;',./]|f\d{1,2}|space|enter|tab|delete|backspace|home|end|pageup|pagedown|arrow(?:up|down|left|right))$/
/** Custom key bindings: action id to a few canonical keys. Anything that is not a plain key name is dropped. */
export function parseEditKeys(value: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [id, keys] of Object.entries(value).slice(0, 200)) {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(id) || !Array.isArray(keys)) continue
    const clean = [...new Set(keys.filter((key): key is string => typeof key === 'string' && KEY_NAME.test(key)))].slice(0, 3)
    out[id] = clean
  }
  return out
}

function parseConsent(saved: Record<string, unknown>): Record<AgentId, boolean> {
  const consent = saved.aiConsent && typeof saved.aiConsent === 'object' ? saved.aiConsent as Record<string, unknown> : {}
  return { claude: consent.claude === true, codex: consent.codex === true, opencode: consent.opencode === true }
}

/** Reads saved preferences, keeping a default for anything missing or invalid. */
export function parsePreferences(raw: string | null): Preferences {
  let saved: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(raw ?? '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed
  } catch { /* fall back to defaults */ }
  const base = DEFAULT_PREFERENCES
  const aiConsent = parseConsent(saved)
  const aiProvider = pick(saved.aiProvider, PROVIDERS, base.aiProvider)
  return {
    // An assistant is only used after the user agreed to send it transcript text.
    aiProvider: aiProvider !== 'local' && !aiConsent[aiProvider] ? 'local' : aiProvider,
    aiQuality: pick(saved.aiQuality, AI_QUALITIES, base.aiQuality),
    aiUseGpu: flag(saved.aiUseGpu, base.aiUseGpu),
    aiConsent,
    aiModel: typeof saved.aiModel === 'string' && MODEL_NAME.test(saved.aiModel.trim()) ? saved.aiModel.trim() : base.aiModel,
    editSwitches: parseSwitches(saved.editSwitches),
    editResolution: pick(saved.editResolution, [720, 1080, 1440, 2160], base.editResolution),
    editFps: pick(saved.editFps, [24, 30, 60], base.editFps),
    editLoudness: pick(saved.editLoudness, [0, -14, -16, -23], base.editLoudness),
    editKeys: parseEditKeys(saved.editKeys),
    defaultFormat: pick(saved.defaultFormat, FORMATS, base.defaultFormat),
    defaultQuality: pick(saved.defaultQuality, QUALITIES, base.defaultQuality),
    fileNameParts: parseFileNameParts(saved),
    openFolderAfterExport: flag(saved.openFolderAfterExport, base.openFolderAfterExport),
    levelAudio: flag(saved.levelAudio, base.levelAudio),
    backgroundUpdates: flag(saved.backgroundUpdates, base.backgroundUpdates),
    snapDefault: flag(saved.snapDefault, base.snapDefault),
    autoTranscribe: flag(saved.autoTranscribe, base.autoTranscribe),
    youtubeChannelId: typeof saved.youtubeChannelId === 'string' && CHANNEL_ID.test(saved.youtubeChannelId) ? saved.youtubeChannelId : base.youtubeChannelId,
    publishTargets: parseTargets(saved.publishTargets, saved.youtubeChannelId),
    // Publishing is a decision made each time. A saved "on", "public" or "no copy" is not restored,
    // so an old choice can never publish something the person did not just choose.
    youtubePrivacy: saved.youtubePrivacy === 'public' ? base.youtubePrivacy : pick(saved.youtubePrivacy, PRIVACIES, base.youtubePrivacy),
    youtubeEnabled: base.youtubeEnabled,
    youtubeKeepCopy: base.youtubeKeepCopy,
    youtubeTimes: parseTimes(saved.youtubeTimes, base.youtubeTimes),
  }
}

export function readPreferences(storage: Pick<Storage, 'getItem'>): Preferences {
  try {
    return parsePreferences(storage.getItem(PREFERENCES_KEY))
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export function writePreferences(storage: Pick<Storage, 'setItem'>, preferences: Preferences) {
  try {
    storage.setItem(PREFERENCES_KEY, JSON.stringify(preferences))
    return true
  } catch {
    return false
  }
}

/**
 * The file name sent to export, e.g. "Moon Tour - 01 - Lava plains". Returns
 * undefined when nothing applies so the exporter falls back to its default name.
 */
export function exportFileName(
  parts: FileNameParts, clip: { title?: string; number: number; video: string },
) {
  const pieces = [
    parts.video ? clip.video.trim() : '',
    parts.number ? String(clip.number).padStart(2, '0') : '',
    parts.title ? clip.title?.trim() ?? '' : '',
  ].filter(Boolean)
  return pieces.length ? pieces.join(' - ') : undefined
}

/** A short example shown next to the setting. */
export function fileNameExample(parts: FileNameParts) {
  return exportFileName(parts, { title: 'Lava plains', number: 1, video: 'Moon Tour' }) ?? 'Moon Tour - Clip 01'
}

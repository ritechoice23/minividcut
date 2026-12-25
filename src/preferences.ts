import { STANDARD_OUTPUT, type ClipOutput } from './clip-output.ts'
import { DEFAULT_SWITCHES, parseSwitches, type EditSwitches } from './edit-capabilities.ts'
import { parseKeyMap } from './shared/keys.ts'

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

export type Preferences = ClipOutput & {
  defaultFormat: Format
  defaultQuality: Quality
  fileNameParts: FileNameParts
  openFolderAfterExport: boolean
  backgroundUpdates: boolean
  snapDefault: boolean
  /** Transcribe every video as soon as it opens, so words are ready without pressing Transcribe. */
  autoTranscribe: boolean
  /** What finds clips: the on-device model or an installed assistant. */
  aiProvider: AiProvider
  /** Run the on-device model on the graphics card when there is one. */
  aiUseGpu: boolean
  /** Assistants the user agreed to send transcript text to. */
  aiConsent: Record<AgentId, boolean>
  /** The model of each assistant. Empty uses the assistant's own default. */
  aiModels: Record<AgentId, string>
  /** How long each assistant thinks: low to ultra. Empty leaves it to the assistant. */
  aiThinking: Record<AgentId, string>
  /** Assistants that may also receive small sample frames of an edit. Agreed to separately from transcript text. */
  aiFrames: Record<AgentId, boolean>
  /** Whether the person was told about that. Until then no picture is sent. */
  aiFramesTold: boolean
  /** Whether an assistant may take a picture of the MiniVidCut window when it is asked about it. */
  aiWindow: boolean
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
  /** The person's own keys for Clips actions, by action id, over the defaults. */
  clipKeys: Record<string, string[]>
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
  ...STANDARD_OUTPUT,
  backgroundUpdates: true,
  snapDefault: true,
  autoTranscribe: true,
  aiProvider: 'local',
  aiUseGpu: true,
  aiConsent: { claude: false, codex: false, opencode: false },
  aiModels: { claude: 'claude-sonnet-5-6', codex: '', opencode: '' },
  aiThinking: { claude: 'low', codex: 'low', opencode: '' },
  aiFrames: { claude: true, codex: true, opencode: true },
  aiFramesTold: false,
  aiWindow: false,
  editSwitches: DEFAULT_SWITCHES,
  editResolution: 1080,
  editFps: 30,
  editLoudness: 0,
  editKeys: {},
  clipKeys: {},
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
const MODEL_NAME = /^(?!-)[A-Za-z0-9._:/#@+-]{1,120}$/
const THINKING = ['', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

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

/** Custom key bindings: action id to a few canonical keys. Anything that is not a plain key name is dropped. */
export const parseEditKeys = parseKeyMap

/** Only a saved `true` counts as agreement. */
function parseAgreed(value: unknown): Record<AgentId, boolean> {
  const agreed = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return { claude: agreed.claude === true, codex: agreed.codex === true, opencode: agreed.opencode === true }
}

/**
 * Before 2.0 pictures were off until turned on, and "off" was saved for everyone. If any was on,
 * these are the person's own choices and stay. Otherwise the new default applies, and they are told.
 */
function parseFrames(saved: Record<string, unknown>): Pick<Preferences, 'aiFrames' | 'aiFramesTold'> {
  const aiFrames = parseAgreed(saved.aiFrames)
  if (typeof saved.aiFramesTold === 'boolean') return { aiFrames, aiFramesTold: saved.aiFramesTold }
  return Object.values(aiFrames).some(Boolean) ? { aiFrames, aiFramesTold: true } : { aiFrames: { ...DEFAULT_PREFERENCES.aiFrames }, aiFramesTold: false }
}

/** Whether this assistant may be sent pictures of the edit now. */
export const seesEdit = (preferences: Pick<Preferences, 'aiFrames' | 'aiFramesTold'>, agent: AgentId): boolean =>
  preferences.aiFramesTold && preferences.aiFrames[agent]

/** Only the Windows app can draw its own window without the system's screen recording permission. */
export const canShowWindow = () => typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent)

/** The model and thinking level of each assistant. Before these existed there was one "Best" choice and a model for OpenCode only. */
function parseChoices(saved: Record<string, unknown>): Pick<Preferences, 'aiModels' | 'aiThinking'> {
  const base = DEFAULT_PREFERENCES
  const record = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const thinking: Record<string, unknown> = saved.aiQuality === 'best' ? { claude: 'medium', codex: 'medium', ...record(saved.aiThinking) } : record(saved.aiThinking)
  const models: Record<string, unknown> = { opencode: saved.aiModel, ...record(saved.aiModels) }
  const model = (id: AgentId) => {
    const name = typeof models[id] === 'string' ? (models[id] as string).trim() : null
    return name === '' || (name && MODEL_NAME.test(name)) ? name : base.aiModels[id]
  }
  const level = (id: AgentId) => pick(thinking[id], THINKING, base.aiThinking[id]) as string
  return {
    aiModels: { claude: model('claude'), codex: model('codex'), opencode: model('opencode') },
    aiThinking: { claude: level('claude'), codex: level('codex'), opencode: level('opencode') },
  }
}

/** Reads saved preferences, keeping a default for anything missing or invalid. */
export function parsePreferences(raw: string | null): Preferences {
  let saved: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(raw ?? '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed
  } catch { /* fall back to defaults */ }
  const base = DEFAULT_PREFERENCES
  const aiConsent = parseAgreed(saved.aiConsent)
  const aiProvider = pick(saved.aiProvider, PROVIDERS, base.aiProvider)
  return {
    // An assistant is only used after the user agreed to send it transcript text.
    aiProvider: aiProvider !== 'local' && !aiConsent[aiProvider] ? 'local' : aiProvider,
    aiUseGpu: flag(saved.aiUseGpu, base.aiUseGpu),
    aiConsent,
    ...parseChoices(saved),
    ...parseFrames(saved),
    aiWindow: flag(saved.aiWindow, base.aiWindow),
    editSwitches: parseSwitches(saved.editSwitches),
    editResolution: pick(saved.editResolution, [720, 1080, 1440, 2160], base.editResolution),
    editFps: pick(saved.editFps, [24, 30, 60], base.editFps),
    editLoudness: pick(saved.editLoudness, [0, -14, -16, -23], base.editLoudness),
    editKeys: parseEditKeys(saved.editKeys),
    clipKeys: parseKeyMap(saved.clipKeys),
    defaultFormat: pick(saved.defaultFormat, FORMATS, base.defaultFormat),
    defaultQuality: pick(saved.defaultQuality, QUALITIES, base.defaultQuality),
    fileNameParts: parseFileNameParts(saved),
    openFolderAfterExport: flag(saved.openFolderAfterExport, base.openFolderAfterExport),
    clipResolution: pick(saved.clipResolution, [720, 1080, 1440, 2160], base.clipResolution),
    clipFps: pick(saved.clipFps, [0, 24, 30, 60], base.clipFps),
    // Before there was a choice of loudness, evening it out was on or off.
    clipLoudness: pick(saved.clipLoudness, [0, -14, -16, -23], saved.levelAudio === false ? 0 : base.clipLoudness),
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

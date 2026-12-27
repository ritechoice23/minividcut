// Problem reports and feature requests. The feedback worker files each one as a public GitHub issue,
// so nobody needs an account. When it cannot be reached, the person can finish a draft on GitHub instead.
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { BRAND } from './brand.ts'

export type FeedbackKind = 'bug' | 'feature'
export type FeedbackDraft = {
  /** New for every version of the text, so sending one again after a lost answer files one issue. */
  id: string
  kind: FeedbackKind
  title: string
  details: string
  /** Only asked for with a problem. */
  steps: string
  includeSystem: boolean
}

export const ISSUES_URL = `${BRAND.source}/issues`
/** Windows opens addresses only up to 2,083 characters, so a longer report goes by the clipboard. */
export const MAX_ADDRESS = 2000
/** The worker refuses anything longer. */
export const MAX_TITLE = 120
export const MAX_DETAILS = 10_000
export const MAX_STEPS = 5_000
export const PASTE_HERE = 'Paste your text here. MiniVidCut copied it for you.'

/** Files in .github/ISSUE_TEMPLATE. GitHub adds the label each one names. */
const TEMPLATES: Record<FeedbackKind, string> = { bug: 'bug_report.yml', feature: 'feature_request.yml' }

const emptyDraft = (): FeedbackDraft => ({ id: crypto.randomUUID(), kind: 'bug', title: '', details: '', steps: '', includeSystem: true })
const KEPT = 'minividcut-feedback'

/** The unsent text from last time, or an empty draft when there is none that can be read. */
export function readDraft(text: string | null | undefined): FeedbackDraft {
  const empty = emptyDraft()
  try {
    const kept = JSON.parse(text ?? 'null') as Partial<FeedbackDraft> | null
    if (!kept || typeof kept !== 'object') return empty
    const words = (value: unknown, limit: number) => typeof value === 'string' ? value.slice(0, limit) : ''
    return {
      id: typeof kept.id === 'string' && kept.id ? kept.id : empty.id,
      kind: kept.kind === 'feature' ? 'feature' : 'bug',
      title: words(kept.title, MAX_TITLE), details: words(kept.details, MAX_DETAILS), steps: words(kept.steps, MAX_STEPS),
      includeSystem: kept.includeSystem !== false,
    }
  } catch { return empty }
}

const storage = () => typeof window === 'undefined' ? undefined : window.localStorage
function lastDraft() {
  try { return readDraft(storage()?.getItem(KEPT)) } catch { return emptyDraft() }
}

/** Kept outside the dialog and on this computer, so what was typed is still there until it is sent. */
export const feedback = createStore<FeedbackDraft>(lastDraft)
feedback.subscribe(draft => {
  try {
    if (draft.title || draft.details || draft.steps) storage()?.setItem(KEPT, JSON.stringify(draft))
    else storage()?.removeItem(KEPT)
  } catch { /* Without room to keep it, the text still lasts until the app closes. */ }
})
export const useFeedback = () => useStore(feedback)
export const changeFeedback = (change: Partial<FeedbackDraft>) => feedback.setState({ ...change, id: crypto.randomUUID() })
export const clearFeedback = () => feedback.setState({ ...emptyDraft(), kind: feedback.getState().kind })

const dialog = createStore(() => ({ open: false }))
export const useFeedbackOpen = () => useStore(dialog, state => state.open)
export const closeFeedback = () => dialog.setState({ open: false })
/** Opens the dialog from anywhere, on the kind that was asked for or the one it was left on. */
export function openFeedback(kind?: FeedbackKind) {
  if (kind) changeFeedback({ kind })
  dialog.setState({ open: true })
}

/** A report cut to `room`. The start says the version and the end is what just happened, so the middle goes. */
export function newest(report: string, room: number): string {
  if (report.length <= room) return report
  const [first] = report.split('\n', 1)
  const start = `${first}\n\n[older details left out]\n`
  if (start.length >= room) return report.slice(0, Math.max(0, room))
  const end = report.slice(start.length - room)
  return start + end.slice(end.indexOf('\n') + 1)
}

/** Opens the dialog with a report from the app itself, after anything already typed. */
export function reportProblem(title: string, report: string) {
  const { title: typed, details } = feedback.getState()
  const kept = details.trim()
  // Pressing the button twice adds the report once.
  if (!kept.includes(report)) {
    const before = kept ? `${kept}\n\n` : ''
    changeFeedback({ title: typed || title, details: before + newest(report, MAX_DETAILS - before.length) })
  }
  openFeedback('bug')
}

/** What the worker is sent. */
export const feedbackReport = (draft: FeedbackDraft, system: string) => ({
  id: draft.id, kind: draft.kind, title: draft.title.trim(), details: draft.details.trim(),
  steps: draft.kind === 'bug' ? draft.steps.trim() : '', system: draft.includeSystem ? system : '',
})

/** The system's name only. The window cannot tell Windows 10 from 11, or one macOS version from another. */
export function systemName(userAgent: string): string {
  if (/Windows/.test(userAgent)) return 'Windows'
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'macOS'
  return /Linux/.test(userAgent) ? 'Linux' : 'an unknown system'
}

export const systemLine = (version: string, userAgent: string) =>
  `${BRAND.name}${version ? ` ${version}` : ''} on ${systemName(userAgent)}`

export const canSend = (draft: FeedbackDraft) => Boolean(draft.title.trim() && draft.details.trim())

function address(kind: FeedbackKind, fields: Record<string, string>): string {
  const query = new URLSearchParams({ template: TEMPLATES[kind] })
  for (const [name, value] of Object.entries(fields)) if (value) query.set(name, value)
  return `${ISSUES_URL}/new?${query}`
}

/**
 * The address that opens the draft. When the text does not fit in it, `copy` holds the text to put on
 * the clipboard, and the draft says where to paste it.
 */
export function issueDraft(draft: FeedbackDraft, system: string): { url: string; copy?: string } {
  const title = draft.title.trim().slice(0, MAX_TITLE)
  const details = draft.details.trim()
  const steps = draft.kind === 'bug' ? draft.steps.trim() : ''
  const about = draft.includeSystem ? system : ''
  const url = address(draft.kind, { title, details, steps, system: about })
  if (url.length <= MAX_ADDRESS) return { url }
  const copy = steps ? `${details}\n\nSteps to make it happen again\n\n${steps}` : details
  const short = address(draft.kind, { title, details: PASTE_HERE, system: about })
  // A title in Chinese takes nine characters a letter in an address, and still fits.
  return { url: short, copy }
}

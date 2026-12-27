// Notes what goes wrong in the window in the app's own problem log. Nothing leaves this computer
// unless the person reads it in the feedback dialog and sends it.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { reportProblem } from './feedback.ts'

/** One fault can repeat on every frame, so a session notes only so many. */
const MOST = 50
let noted = 0
let last = ''

export function describeProblem(error: unknown): string {
  if (error instanceof Error) {
    // Some engines repeat the message at the top of the stack and some leave it out.
    const stack = error.stack ?? ''
    return stack.includes(error.message) ? stack : `${error.name}: ${error.message}\n${stack}`.trim()
  }
  if (typeof error === 'string') return error
  try { return JSON.stringify(error) ?? String(error) } catch { return String(error) }
}

export function noteProblem(area: string, error: unknown, more = '') {
  const text = [describeProblem(error), more.trim()].filter(Boolean).join('\n').slice(0, 4000)
  if (!isTauri() || noted >= MOST || text === last) return
  noted += 1
  last = text
  void invoke('problem_note', { area, text }).catch(() => {})
}

/** The version, the system and the latest problems, for pasting into a report. */
export const problemLog = () => invoke<string>('problem_log')
export const copyProblems = async () => navigator.clipboard.writeText(await problemLog())
/** Opens the feedback dialog with the problems filled in, to read and change before sending. */
export const reportProblems = async (title: string) => reportProblem(title, await problemLog())

export function watchProblems() {
  window.addEventListener('error', event => {
    // Browsers report this harmless one whenever a layout takes a second pass.
    if (event.message?.startsWith('ResizeObserver loop')) return
    noteProblem('window', event.error ?? event.message)
  })
  window.addEventListener('unhandledrejection', event => noteProblem('window', event.reason))
}

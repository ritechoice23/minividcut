// Talks to the assistant on this PC for the Edits chat.
import { Channel, invoke } from '@tauri-apps/api/core'
import { agentChoice } from './agent-choice'
import { AGENT_CANCELED } from './agents.ts'
import type { AgentEvent } from './edit-ask.ts'
import { mayDispatch } from './edit-ai.ts'
import type { AgentId, Preferences } from './preferences'

const BUSY_RETRY_MS = 1500
const BUSY_RETRIES = 80
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))

export type AgentLine = { owner: string; provider: AgentId; preferences: () => Preferences; stopped: () => boolean }

/** The assistant answers one request at a time, and Clips may be using it: wait for it instead of failing. */
async function whenFree<T>(line: AgentLine, call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (line.stopped()) throw Error(AGENT_CANCELED)
    if (!mayDispatch(line.preferences(), line.provider)) throw Error('Assistant permission changed.')
    try { return await call() } catch (error) {
      if (typeof error !== 'string' || !error.includes('Another assistant task') || attempt >= BUSY_RETRIES) throw error
      await wait(BUSY_RETRY_MS)
    }
  }
}

/** One question that needs no memory of the others. */
export const askOnce = (line: AgentLine, prompt: string, task: 'edit' | 'assist') => whenFree(line, () =>
  invoke<string>('run_agent_search', { owner: line.owner, provider: line.provider, ...agentChoice(line.preferences(), line.provider), prompt, task }))

/** One turn of the editing conversation, reported while it is being written. */
export const askEditor = (line: AgentLine, parts: { intro: string; history: string; turn: string; images: readonly string[]; tools?: readonly unknown[] }, report: (event: AgentEvent) => void) =>
  whenFree(line, async () => {
    const events = new Channel<AgentEvent>()
    let open = true
    events.onmessage = event => { if (open && !line.stopped()) report(event) }
    try {
      return await invoke<string>('run_edit_agent', { request: { owner: line.owner, provider: line.provider, ...agentChoice(line.preferences(), line.provider), ...parts }, events })
    } finally { open = false }
  })

/** Gives what the editor did, or found, back to the assistant that asked for it. */
export const answerTool = (call: number, answer: { text: string; images?: string[]; error?: boolean }) => { void invoke('answer_edit_tool', { call, answer }).catch(() => {}) }
/** The assistant runs but may not reach the editor's tools, so it can only answer in one go. */
export const withoutTools = (error: unknown) => error === 'editor-tools-unavailable'

export const cancelAgent = (owner: string) => { void invoke('cancel_edit_agent', { owner }).catch(() => {}) }
/** Lets go of the assistant kept open for this edit. */
export const endEditor = () => { void invoke('end_edit_agent').catch(() => {}) }

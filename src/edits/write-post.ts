// Writes the title and description of a post from what is said in the edit, with the assistant
// chosen in Settings or, without one, a title from the model on this computer.

import { Channel, invoke } from '@tauri-apps/api/core'
import { agentChoice } from '../agent-choice'
import { AgentFormatError, agentMessage, agentMeta, buildTitlePrompt, parseAgentDescription, parseAgentTitle } from '../agents'
import { clipActions } from '../clips/action-registry'
import { TITLE_DOWNLOAD_KEY } from '../clips/editor-shared'
import type { EditDocument } from '../edit-doc.ts'
import { spokenText } from '../edit-post.ts'
import type { Preferences } from '../preferences'
import { message } from './edits-format.ts'

const writer = (preferences: Preferences) => preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null

/** Whether a post can be written without asking first: there are words, and the way to write is already agreed to. */
export const canWriteUnasked = (doc: EditDocument, preferences: Preferences) =>
  !!spokenText(doc) && (!!writer(preferences) || localStorage.getItem(TITLE_DOWNLOAD_KEY) === 'yes')

/** The title and description, or null when the person declined the download. Throws what to tell the person. */
export async function writePost(doc: EditDocument, preferences: Preferences, report: (text: string) => void): Promise<{ title: string; description: string } | null> {
  const said = spokenText(doc)
  if (!said) throw Error('There are no words in this video to write from yet. Type a title, or transcribe the video first.')
  const agent = writer(preferences)
  if (!agent) {
    if (!await clipActions.confirmTitleDownload(false, true)) return null
    const progress = new Channel<string>()
    progress.onmessage = report
    return { title: await invoke<string>('generate_title', { transcript: said, gpu: preferences.aiUseGpu, progress }), description: '' }
  }
  try {
    // An answer in the wrong shape gets one more try.
    for (let attempt = 0; ; attempt++) {
      const raw = await invoke<string>('run_agent_search', { provider: agent, ...agentChoice(preferences, agent), task: 'titles', prompt: buildTitlePrompt(said, 6000) })
      try { return { title: parseAgentTitle(raw), description: parseAgentDescription(raw) } } catch (error) { if (!(error instanceof AgentFormatError) || attempt) throw error }
    }
  } catch (error) { throw Error(agentMessage(error, agentMeta(agent).name) || message(error)) }
}

/** Writes a clip's title, and with an assistant its description, from what is said in the clip. */
import { Channel, invoke } from '@tauri-apps/api/core'
import { agentChoice } from '../agent-choice'
import { AgentFormatError, buildTitlePrompt, parseAgentDescription, parseAgentTitle } from '../agents'
import type { CaptionProgress } from '../CaptionEditor'
import type { CaptionCue } from '../captions'
import type { Clip } from '../clip'
import type { AgentId, Preferences } from '../preferences'
import type { SpeechQueue } from './speech-queue'

export type ClipTitleRequest = {
  clip: Clip
  source: { path: string; duration: number }
  /** The assistant that writes titles, or null for the on-device model. */
  titleAgent: AgentId | null
  preferences: Preferences
  withSpeech: SpeechQueue['run']
  /** True once the result is no longer wanted: another video opened, or titles were turned off. */
  stale: () => boolean
  onProgress: (text: string) => void
}

/** The title and description, 'no-speech' when the clip is silent, or null when stopped or nothing came back. */
export async function writeClipTitle({ clip, source, titleAgent, preferences, withSpeech, stale, onProgress }: ClipTitleRequest):
  Promise<{ title: string; description: string } | 'no-speech' | null> {
  onProgress('Preparing clip title…')
  let transcript = clip.captions?.cues.map(cue => cue.text).join(' ').trim()
  if (!transcript) {
    onProgress('Transcribing clip for its title…')
    const progress = new Channel<CaptionProgress>()
    progress.onmessage = update => {
      if (!stale() && update.stage === 'downloading') {
        onProgress(`Downloading speech model… ${Math.round(update.fraction * 100)}%`)
      }
    }
    const cues = await withSpeech('title', () => invoke<CaptionCue[]>('generate_captions', {
      request: { path: source.path, range: { start: clip.start, end: clip.end }, duration: source.duration, allowDownload: true },
      progress,
    }))
    transcript = cues.map(cue => cue.text).join(' ').trim()
  }
  if (stale()) return null
  if (!transcript) return 'no-speech'
  let title: string | undefined
  let description = ''
  if (titleAgent) {
    onProgress('Writing a title…')
    // An answer in the wrong shape gets one more try.
    for (let attempt = 0; attempt < 2 && !title; attempt++) {
      const raw = await invoke<string>('run_agent_search', {
        provider: titleAgent, ...agentChoice(preferences, titleAgent), task: 'titles', prompt: buildTitlePrompt(transcript),
      })
      if (stale()) return null
      try {
        title = parseAgentTitle(raw)
        description = parseAgentDescription(raw)
      } catch (error) {
        if (!(error instanceof AgentFormatError) || attempt) throw error
      }
    }
  } else {
    const progress = new Channel<string>()
    progress.onmessage = status => { if (!stale()) onProgress(status) }
    title = await invoke<string>('generate_title', { transcript, gpu: preferences.aiUseGpu, progress })
  }
  if (stale() || !title) return null
  return { title, description }
}

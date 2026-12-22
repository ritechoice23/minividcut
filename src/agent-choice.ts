import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import type { AgentId, Preferences } from './preferences'

/** A model an assistant offers. An empty `efforts` means the thinking level cannot be chosen here. */
export type AgentModel = { id: string; name: string; efforts: readonly string[] }

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
/** Claude Code has no list to ask for. Full names are used because its short ones can be pointed elsewhere by the PC's settings. */
const CLAUDE_MODELS: readonly AgentModel[] = [
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: LEVELS },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', efforts: LEVELS },
  { id: 'claude-opus-5-6', name: 'Opus 5.6', efforts: LEVELS },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', efforts: LEVELS },
]
const EFFORT_NAMES: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' }
export const effortName = (level: string) => EFFORT_NAMES[level] ?? 'Automatic'

/** What every request to an assistant is sent with. */
export const agentChoice = (preferences: Preferences, id: AgentId) =>
  ({ model: preferences.aiModels[id] || null, effort: preferences.aiThinking[id] || null })

/** The levels to offer: the model's own, or for an unnamed model those every listed one shares. */
export function effortsFor(models: readonly AgentModel[], model: string): readonly string[] {
  const found = models.find(entry => entry.id === model)
  if (found) return found.efforts
  if (model || !models.length) return []
  return models[0].efforts.filter(level => models.every(entry => entry.efforts.includes(level)))
}

/** Picks a model, dropping a thinking level the new one does not have. */
export function chooseModel(preferences: Preferences, id: AgentId, model: string, models: readonly AgentModel[]): Preferences {
  const kept = effortsFor(models, model).includes(preferences.aiThinking[id])
  return { ...preferences, aiModels: { ...preferences.aiModels, [id]: model }, ...(kept ? {} : { aiThinking: { ...preferences.aiThinking, [id]: '' } }) }
}

const listed: Partial<Record<AgentId, readonly AgentModel[]>> = { claude: CLAUDE_MODELS }
/** The models of an assistant, asked for once and then remembered. */
export function useAgentModels(id: AgentId | null): readonly AgentModel[] {
  const [, loaded] = useState(0)
  useEffect(() => {
    if (!id || listed[id]) return
    let gone = false
    void invoke<AgentModel[]>('agent_models', { provider: id }).then(models => {
      if (!Array.isArray(models) || !models.length) return
      listed[id] = models
      if (!gone) loaded(count => count + 1)
    }).catch(() => { /* the assistant's own default still works */ })
    return () => { gone = true }
  }, [id])
  return (id && listed[id]) || []
}

import { agentMeta } from './agents'
import { chooseModel, effortName, effortsFor, useAgentModels } from './agent-choice'
import type { AgentId, Preferences } from './preferences'
import { Choice } from './ui/controls'

/** The model and thinking level of one assistant. The same two lists sit in the chat and in Settings. */
export function AgentChoice({ id, preferences, onPreferences, inline }: {
  id: AgentId; preferences: Preferences; onPreferences: (next: Preferences) => void; inline?: boolean
}) {
  const models = useAgentModels(id)
  const model = preferences.aiModels[id]
  const effort = preferences.aiThinking[id]
  const levels = effortsFor(models, model)
  const own = `${agentMeta(id).name} default`
  return <>
    <Choice inline={inline} bare={!inline} label="Model" title="Model" value={model} onChange={next => onPreferences(chooseModel(preferences, id, next, models))}
      options={[{ value: '', label: inline ? 'Default model' : own }, ...models.map(entry => ({ value: entry.id, label: entry.name })),
        ...(model && !models.some(entry => entry.id === model) ? [{ value: model, label: model }] : [])]} />
    {levels.length > 0 && <Choice inline={inline} bare={!inline} label="Thinking" title="How long it thinks before answering. More is slower and uses more of your plan." value={levels.includes(effort) ? effort : ''}
      onChange={next => onPreferences({ ...preferences, aiThinking: { ...preferences.aiThinking, [id]: next } })}
      options={[{ value: '', label: inline ? 'Auto thinking' : 'Automatic' }, ...levels.map(level => ({ value: level, label: inline ? `${effortName(level)} thinking` : effortName(level) }))]} />}
  </>
}

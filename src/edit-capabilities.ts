// E72 — what the Edits workspace offers, and how to take one part of it away.
//
// The three parts that can fail independently each have their own switch: the
// assistant, the style presets and the desktop renderer. Turning one off must
// never cost anybody their work, so none of them gates opening, editing,
// undoing, saving or deleting an edit. A build with all three off is still a
// working timeline editor, and an edit saved while they were on reopens
// unchanged when they are off again.

import type { Preferences } from './preferences'

export type Capability = 'assistant' | 'styles' | 'renderer'
export const CAPABILITIES: Capability[] = ['assistant', 'styles', 'renderer']

/** On unless a build has been told otherwise. Each is independent of the others. */
export type EditSwitches = Record<Capability, boolean>
export const DEFAULT_SWITCHES: EditSwitches = { assistant: true, styles: true, renderer: true }

export function parseSwitches(value: unknown): EditSwitches {
  const saved = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return Object.fromEntries(
    CAPABILITIES.map(name => [name, saved[name] === false ? false : true]),
  ) as EditSwitches
}

export type Availability = { on: boolean; why: string }

/**
 * What this build can do right now. `why` is for the person, and is empty when
 * the capability is on.
 */
export function editCapabilities(
  preferences: Pick<Preferences, 'editSwitches'>,
  env: { desktop: boolean },
): Record<Capability, Availability> {
  const switches = preferences.editSwitches
  return {
    // Whether a provider is chosen and consented to is a separate question,
    // asked where the request is sent. This only says whether the build offers
    // assistant editing at all.
    assistant: switches.assistant
      ? { on: true, why: '' }
      : { on: false, why: 'Assistant editing is turned off in this version. Local tools and manual editing still work.' },
    styles: switches.styles
      ? { on: true, why: '' }
      : { on: false, why: 'Editing styles are turned off in this version. Your timeline is unaffected.' },
    renderer: !switches.renderer
      ? { on: false, why: 'Export is turned off in this version. Your edit is still saved and can be exported by a later version.' }
      : env.desktop
        ? { on: true, why: '' }
        : { on: false, why: 'Open MiniVidCut as a desktop app to export.' },
  }
}

/**
 * Nothing a switch controls may stop somebody reaching work they already have.
 * Named here so the rule is testable rather than remembered.
 */
export const alwaysAvailable = ['open', 'edit', 'undo', 'save', 'rename', 'delete'] as const

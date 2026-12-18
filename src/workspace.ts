export type AppTab = 'projects' | 'clips' | 'edits' | 'record'

export const TAB_LABELS: Record<AppTab, string> = { projects: 'Projects', clips: 'Clips', edits: 'Edits', record: 'Record' }

export type Capture = {
  camera: boolean; microphone: boolean; screen: boolean; systemAudio: boolean
  monitoring: boolean; phone: boolean; globalKeys: boolean; screenControls: boolean; privacySettings: boolean
}

export function workspaceTabs(capture?: Capture): AppTab[] {
  return capture && (capture.camera || capture.screen || capture.phone)
    ? ['projects', 'clips', 'record'] : ['projects', 'clips', 'edits']
}

export function unavailable(c: Capture): string[] {
  return [
    !c.camera && 'Camera capture is unavailable on this system.',
    !c.microphone && 'Microphone capture is unavailable on this system.',
    !c.screen && 'Screen and window capture are unavailable on this system.',
    !c.systemAudio && 'System audio capture is unavailable on this system.',
    !c.monitoring && 'Live audio monitoring is unavailable on this system.',
    !c.phone && 'Phone cameras are unavailable on this system.',
  ].filter((message): message is string => !!message)
}
